package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/MoeForge/moego/base64"
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/relaykit/types"

	"github.com/gin-gonic/gin"
	"golang.org/x/image/webp"
)

// FileService handles file loading, decoding, and caching.
// Callers use the same entry point for all file sources.

// maxRemoteMediaURLsPerRequest bounds how many distinct remote media URLs (image_url, file,
// audio and similar parts) one relay request can make the gateway download, so a single
// request cannot fan out into an unbounded number of outbound fetches. It matches the
// Anthropic Messages per-request image limit; larger batches can inline media as base64.
const maxRemoteMediaURLsPerRequest = 100

// remoteMediaFetchMu serializes updates of the per-request remote fetch counter.
var remoteMediaFetchMu sync.Mutex

// reserveRemoteMediaFetch counts one remote download against the request's limit.
func reserveRemoteMediaFetch(c *gin.Context) error {
	remoteMediaFetchMu.Lock()
	defer remoteMediaFetchMu.Unlock()
	fetches := c.GetInt(string(constant.ContextKeyRemoteMediaFetches)) + 1
	if fetches > maxRemoteMediaURLsPerRequest {
		return types.NewErrorWithStatusCode(
			errors.New(i18n.T(c, i18n.MsgRelayTooManyRemoteMediaURLs, map[string]any{"Max": maxRemoteMediaURLsPerRequest})),
			types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry(),
		)
	}
	c.Set(string(constant.ContextKeyRemoteMediaFetches), fetches)
	return nil
}

// reserveRemoteMediaBytes counts one downloaded file against the request's total remote
// media budget. The budget equals the per-file limit (MAX_FILE_DOWNLOAD_MB), so all the
// remote media of one request together cannot hold more memory than one maximum-size file.
func reserveRemoteMediaBytes(c *gin.Context, size int) error {
	remoteMediaFetchMu.Lock()
	defer remoteMediaFetchMu.Unlock()
	total := c.GetInt(string(constant.ContextKeyRemoteMediaBytes)) + size
	if total > constant.MaxFileDownloadMB*1024*1024 {
		return types.NewErrorWithStatusCode(
			errors.New(i18n.T(c, i18n.MsgRelayRemoteMediaTooLarge, map[string]any{"MaxMB": constant.MaxFileDownloadMB})),
			types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry(),
		)
	}
	c.Set(string(constant.ContextKeyRemoteMediaBytes), total)
	return nil
}

// getContextCacheKey returns the request-context cache key for a URL.
func getContextCacheKey(url string) string {
	return fmt.Sprintf("file_cache_%s", common.GenerateHMAC(url))
}

// getBase64ContextCacheKey returns the request-context cache key for base64 data.
func getBase64ContextCacheKey(data string, mimeType string) string {
	return "b64_cache_" + common.GenerateHMAC(mimeType) + common.GenerateHMAC(data)
}

// LoadFileSource loads the file data for a source.
// It handles cache lookups and selects the loader for each source type.
func LoadFileSource(c *gin.Context, source types.FileSource, reason ...string) (*types.CachedFileData, error) {
	if source == nil {
		return nil, fmt.Errorf("file source is nil")
	}

	if common.DebugEnabled {
		logger.LogDebug(c, "LoadFileSource starting for: %s", source.GetIdentifier())
	}

	// Cache reads and cleanup registration share the source's load lock.
	source.Mu().Lock()
	defer source.Mu().Unlock()

	if source.HasCache() {
		if c != nil {
			registerSourceForCleanup(c, source)
		}
		return source.GetCache(), nil
	}

	// Load by source type, checking the request-context cache for URLs.
	var cachedData *types.CachedFileData
	var contextKey string
	var err error

	switch s := source.(type) {
	case *types.URLSource:
		if c != nil {
			contextKey = getContextCacheKey(s.URL)
			if cached, exists := c.Get(contextKey); exists {
				data := cached.(*types.CachedFileData)
				source.SetCache(data)
				registerSourceForCleanup(c, source)
				return data, nil
			}
			if err := reserveRemoteMediaFetch(c); err != nil {
				return nil, err
			}
		}
		cachedData, err = loadFromURL(c, s.URL, reason...)
	case *types.Base64Source:
		if c != nil {
			contextKey = getBase64ContextCacheKey(s.Base64Data, s.MimeType)
			if cached, exists := c.Get(contextKey); exists {
				data := cached.(*types.CachedFileData)
				source.SetCache(data)
				registerSourceForCleanup(c, source)
				return data, nil
			}
		}
		cachedData, err = loadFromBase64(s.Base64Data, s.MimeType)
	default:
		return nil, fmt.Errorf("unsupported file source type: %T", source)
	}

	if err != nil {
		return nil, err
	}

	// Cache the result.
	source.SetCache(cachedData)
	if contextKey != "" && c != nil {
		c.Set(contextKey, cachedData)
	}

	// Register the source for cleanup at the end of the request.
	if c != nil {
		registerSourceForCleanup(c, source)
	}

	return cachedData, nil
}

// Gin guards individual Get and Set calls, but not a read-modify-write
// of the cleanup list by concurrent loaders of different sources.
var fileCleanupMu sync.Mutex

// registerSourceForCleanup registers a FileSource for cleanup when the request ends.
func registerSourceForCleanup(c *gin.Context, source types.FileSource) {
	if source.IsRegistered() {
		return
	}

	key := string(constant.ContextKeyFileSourcesToCleanup)
	fileCleanupMu.Lock()
	defer fileCleanupMu.Unlock()
	var sources []types.FileSource
	if existing, exists := c.Get(key); exists {
		sources = existing.([]types.FileSource)
	}
	sources = append(sources, source)
	c.Set(key, sources)
	source.SetRegistered(true)
}

// CleanupFileSources releases all file sources registered on this request.
// Call it at the end of the request, usually from middleware.
func CleanupFileSources(c *gin.Context) {
	key := string(constant.ContextKeyFileSourcesToCleanup)
	if sources, exists := c.Get(key); exists {
		var failed []types.FileSource
		for _, source := range sources.([]types.FileSource) {
			if cache := source.GetCache(); cache != nil {
				if err := cache.Close(); err != nil {
					logger.LogWarn(c, common.LogText("Failed to remove cached file: %v", err))
					failed = append(failed, source)
				}
			}
		}
		c.Set(key, failed)
	}
}

// loadFromURL downloads the file at the given URL.
func loadFromURL(c *gin.Context, url string, reason ...string) (*types.CachedFileData, error) {
	// Download the file.
	var maxFileSize = constant.MaxFileDownloadMB * 1024 * 1024

	if common.DebugEnabled {
		logger.LogDebug(c, "loadFromURL: initiating download")
	}
	ctx := context.Background()
	if c != nil && c.Request != nil {
		ctx = c.Request.Context()
	}
	resp, err := DoDownloadRequest(ctx, url, reason...)
	if err != nil {
		return nil, fmt.Errorf("failed to download file from %s: %w", common.MaskSensitiveInfo(url), err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("failed to download file, status code: %d", resp.StatusCode)
	}

	// Read the file up to the size limit.
	if common.DebugEnabled {
		logger.LogDebug(c, "loadFromURL: reading response body")
	}
	// Within a request, stop reading once the file passes what is left of the request's
	// total remote media budget (see reserveRemoteMediaBytes).
	readLimit := maxFileSize
	if c != nil {
		readLimit -= c.GetInt(string(constant.ContextKeyRemoteMediaBytes))
	}
	fileBytes, err := io.ReadAll(io.LimitReader(resp.Body, int64(max(readLimit, 0)+1)))
	if err != nil {
		return nil, fmt.Errorf("failed to read file content: %w", err)
	}
	if len(fileBytes) > maxFileSize {
		return nil, fmt.Errorf("file size exceeds maximum allowed size: %dMB", constant.MaxFileDownloadMB)
	}
	if c != nil {
		if err := reserveRemoteMediaBytes(c, len(fileBytes)); err != nil {
			return nil, err
		}
	}

	// Encode the content as base64.
	base64Data := base64.StdEncoding.EncodeToString(fileBytes)

	// Determine the MIME type.
	mimeType := smartDetectMimeType(resp, url, fileBytes)

	// Decide whether to store the content on disk.
	base64Size := int64(len(base64Data))
	var cachedData *types.CachedFileData

	if shouldUseDiskCache(base64Size) {
		// Use the disk cache.
		diskPath, err := writeToDiskCache(base64Data)
		if err != nil {
			// Fall back to memory if the disk write fails.
			logger.LogWarn(c, common.LogText("Failed to write to disk cache, falling back to memory: %v", err))
			cachedData = types.NewMemoryCachedData(base64Data, mimeType, int64(len(fileBytes)))
		} else {
			cachedData = types.NewDiskCachedData(diskPath, mimeType, int64(len(fileBytes)))
			cachedData.DiskSize = base64Size
			cachedData.OnClose = func(size int64) {
				common.ReleaseDiskCacheFile(diskPath, size)
			}
			common.IncrementDiskFiles(base64Size)
			if common.DebugEnabled {
				logger.LogDebug(c, "File cached to disk: %s, size: %d bytes", diskPath, base64Size)
			}
		}
	} else {
		// Cache the content in memory.
		cachedData = types.NewMemoryCachedData(base64Data, mimeType, int64(len(fileBytes)))
	}

	// Read image metadata for image files.
	if strings.HasPrefix(mimeType, "image/") {
		if common.DebugEnabled {
			logger.LogDebug(c, "loadFromURL: decoding image config")
		}
		config, format, err := decodeImageConfig(fileBytes)
		if err == nil {
			cachedData.ImageConfig = &config
			cachedData.ImageFormat = format
			// Prefer the format reported by the image decoder when available.
			if mimeType == "application/octet-stream" || mimeType == "" {
				cachedData.MimeType = "image/" + format
			}
		}
	}

	return cachedData, nil
}

// shouldUseDiskCache reports whether the file should be cached on disk.
func shouldUseDiskCache(dataSize int64) bool {
	return common.ShouldUseDiskCache(dataSize)
}

// writeToDiskCache stores the data in the disk cache.
func writeToDiskCache(base64Data string) (string, error) {
	return common.WriteDiskCacheFileString(common.DiskCacheTypeFile, base64Data)
}

// smartDetectMimeType identifies the file's MIME type.
func smartDetectMimeType(resp *http.Response, url string, fileBytes []byte) string {
	// 1. Check the Content-Type header.
	mimeType := resp.Header.Get("Content-Type")
	if idx := strings.Index(mimeType, ";"); idx != -1 {
		mimeType = strings.TrimSpace(mimeType[:idx])
	}
	if mimeType != "" && mimeType != "application/octet-stream" {
		return mimeType
	}

	// 2. Check the filename in the Content-Disposition header.
	if cd := resp.Header.Get("Content-Disposition"); cd != "" {
		parts := strings.SplitSeq(cd, ";")
		for part := range parts {
			part = strings.TrimSpace(part)
			if strings.HasPrefix(strings.ToLower(part), "filename=") {
				name := strings.TrimSpace(strings.TrimPrefix(part, "filename="))
				// Strip surrounding quotes.
				if len(name) > 2 && name[0] == '"' && name[len(name)-1] == '"' {
					name = name[1 : len(name)-1]
				}
				if dot := strings.LastIndex(name, "."); dot != -1 && dot+1 < len(name) {
					ext := strings.ToLower(name[dot+1:])
					if ext != "" {
						mt := GetMimeTypeByExtension(ext)
						if mt != "application/octet-stream" {
							return mt
						}
					}
				}
				break
			}
		}
	}

	// 3. Check the file extension in the URL path.
	mt := guessMimeTypeFromURL(url)
	if mt != "application/octet-stream" {
		return mt
	}

	// 4. Inspect the contents with http.DetectContentType.
	if len(fileBytes) > 0 {
		sniffed := http.DetectContentType(fileBytes)
		if sniffed != "" && sniffed != "application/octet-stream" {
			// Strip parameters such as charset.
			if idx := strings.Index(sniffed, ";"); idx != -1 {
				sniffed = strings.TrimSpace(sniffed[:idx])
			}
			return sniffed
		}

		// Check for HEIF/HEIC, which the Go standard library does not recognize.
		if heifMime := detectHEIF(fileBytes); heifMime != "" {
			return heifMime
		}
	}

	// 5. Try decoding the file as an image to identify the format.
	if len(fileBytes) > 0 {
		if _, format, err := decodeImageConfig(fileBytes); err == nil && format != "" {
			return "image/" + strings.ToLower(format)
		}
	}

	// Fallback when the format is unknown.
	return "application/octet-stream"
}

// loadFromBase64 loads a file from a base64 string.
func loadFromBase64(base64String string, providedMimeType string) (*types.CachedFileData, error) {
	var mimeType string
	var cleanBase64 string

	// Handle the data: prefix.
	if strings.HasPrefix(base64String, "data:") {
		before, after, ok := strings.Cut(base64String, ",")
		if ok {
			header := before
			cleanBase64 = after

			if strings.Contains(header, ":") && strings.Contains(header, ";") {
				mimeStart := strings.Index(header, ":") + 1
				mimeEnd := strings.Index(header, ";")
				if mimeStart < mimeEnd {
					mimeType = header[mimeStart:mimeEnd]
				}
			}
		} else {
			cleanBase64 = base64String
		}
	} else {
		cleanBase64 = base64String
	}

	if providedMimeType != "" {
		mimeType = providedMimeType
	}

	decodedData, err := base64.StdEncoding.DecodeString(cleanBase64)
	if err != nil {
		return nil, fmt.Errorf("failed to decode base64 data: %w", err)
	}

	base64Size := int64(len(cleanBase64))
	var cachedData *types.CachedFileData

	if shouldUseDiskCache(base64Size) {
		diskPath, err := writeToDiskCache(cleanBase64)
		if err != nil {
			cachedData = types.NewMemoryCachedData(cleanBase64, mimeType, int64(len(decodedData)))
		} else {
			cachedData = types.NewDiskCachedData(diskPath, mimeType, int64(len(decodedData)))
			cachedData.DiskSize = base64Size
			cachedData.OnClose = func(size int64) {
				common.ReleaseDiskCacheFile(diskPath, size)
			}
			common.IncrementDiskFiles(base64Size)
		}
	} else {
		cachedData = types.NewMemoryCachedData(cleanBase64, mimeType, int64(len(decodedData)))
	}

	if mimeType == "" || strings.HasPrefix(mimeType, "image/") {
		config, format, err := decodeImageConfig(decodedData)
		if err == nil {
			cachedData.ImageConfig = &config
			cachedData.ImageFormat = format
			if mimeType == "" {
				cachedData.MimeType = "image/" + format
			}
		}
	}

	return cachedData, nil
}

// GetImageConfig returns image metadata.
func GetImageConfig(c *gin.Context, source types.FileSource) (image.Config, string, error) {
	cachedData, err := LoadFileSource(c, source, "get_image_config")
	if err != nil {
		return image.Config{}, "", err
	}

	if cachedData.ImageConfig != nil {
		return *cachedData.ImageConfig, cachedData.ImageFormat, nil
	}

	base64Str, err := cachedData.GetBase64Data()
	if err != nil {
		return image.Config{}, "", fmt.Errorf("failed to get base64 data: %w", err)
	}
	decodedData, err := base64.StdEncoding.DecodeString(base64Str)
	if err != nil {
		return image.Config{}, "", fmt.Errorf("failed to decode base64 for image config: %w", err)
	}

	config, format, err := decodeImageConfig(decodedData)
	if err != nil {
		return image.Config{}, "", err
	}

	// A generic attachment can be shared by several sources. Keep the
	// published metadata immutable when decoding it as an image on demand.
	return config, format, nil
}

// GetBase64Data returns the base64-encoded file data.
func GetBase64Data(c *gin.Context, source types.FileSource, reason ...string) (string, string, error) {
	cachedData, err := LoadFileSource(c, source, reason...)
	if err != nil {
		return "", "", err
	}
	base64Str, err := cachedData.GetBase64Data()
	if err != nil {
		return "", "", fmt.Errorf("failed to get base64 data: %w", err)
	}
	return base64Str, cachedData.MimeType, nil
}

// DetectFileType identifies the file type.
func DetectFileType(mimeType string) types.FileType {
	if strings.HasPrefix(mimeType, "image/") {
		return types.FileTypeImage
	}
	if strings.HasPrefix(mimeType, "audio/") {
		return types.FileTypeAudio
	}
	if strings.HasPrefix(mimeType, "video/") {
		return types.FileTypeVideo
	}
	return types.FileTypeFile
}

// decodeImageConfig reads image metadata from a byte slice.
func decodeImageConfig(data []byte) (image.Config, string, error) {
	reader := bytes.NewReader(data)

	config, format, err := image.DecodeConfig(reader)
	if err == nil {
		return config, format, nil
	}

	if _, err := reader.Seek(0, io.SeekStart); err != nil {
		return image.Config{}, "", err
	}
	config, err = webp.DecodeConfig(reader)
	if err == nil {
		return config, "webp", nil
	}

	// Try HEIF/HEIC: parse ISOBMFF ispe box for dimensions
	if heifMime := detectHEIF(data); heifMime != "" {
		formatName := "heif"
		if heifMime == "image/heic" {
			formatName = "heic"
		}
		if w, h, ok := parseHEIFDimensions(data); ok {
			return image.Config{Width: w, Height: h}, formatName, nil
		}
		return image.Config{}, "", fmt.Errorf("failed to decode HEIF/HEIC image dimensions")
	}

	return image.Config{}, "", fmt.Errorf("failed to decode image config: unsupported format")
}

// detectHEIF checks ISOBMFF magic bytes to detect HEIC/HEIF files.
// Returns "image/heic", "image/heif", or "" if not recognized.
func detectHEIF(data []byte) string {
	if len(data) < 12 {
		return ""
	}
	// ISOBMFF: bytes[4:8] must be "ftyp"
	if string(data[4:8]) != "ftyp" {
		return ""
	}
	brand := string(data[8:12])
	switch brand {
	case "heic", "heix", "hevc", "hevx", "heim", "heis":
		return "image/heic"
	case "mif1", "msf1":
		return "image/heif"
	default:
		return ""
	}
}

// parseHEIFDimensions parses ISOBMFF box tree to find the ispe box
// and extract image width/height. Returns (width, height, ok).
func parseHEIFDimensions(data []byte) (int, int, bool) {
	size := len(data)
	if size < 12 {
		return 0, 0, false
	}

	// Walk top-level boxes to find "meta"
	offset := 0
	for offset+8 <= size {
		// Sizes come from the file, so they are compared with the bytes that
		// remain rather than added to the offset, which could overflow.
		remaining := size - offset
		boxSize := int(binary.BigEndian.Uint32(data[offset : offset+4]))
		boxType := string(data[offset+4 : offset+8])
		headerLen := 8

		if boxSize == 1 {
			// 64-bit extended size
			if remaining < 16 {
				break
			}
			extended := binary.BigEndian.Uint64(data[offset+8 : offset+16])
			if extended > uint64(remaining) {
				break
			}
			// #nosec G115 -- extended was checked against the remaining byte count above
			boxSize = int(extended)
			headerLen = 16
		} else if boxSize == 0 {
			// box extends to end of data
			boxSize = remaining
		}

		if boxSize < headerLen || boxSize > remaining {
			break
		}

		if boxType == "meta" {
			// meta is a full box: 4 bytes version/flags after header
			metaData := data[offset+headerLen : offset+boxSize]
			if len(metaData) < 4 {
				return 0, 0, false
			}
			return findISPE(metaData[4:])
		}
		offset += boxSize
	}
	return 0, 0, false
}

// findISPE recursively searches for the ispe box within container boxes.
// Path: meta -> iprp -> ipco -> ispe
func findISPE(data []byte) (int, int, bool) {
	offset := 0
	size := len(data)
	for offset+8 <= size {
		boxSize := int(binary.BigEndian.Uint32(data[offset : offset+4]))
		boxType := string(data[offset+4 : offset+8])
		if boxSize < 8 || boxSize > size-offset {
			break
		}
		content := data[offset+8 : offset+boxSize]
		switch boxType {
		case "iprp", "ipco":
			if w, h, ok := findISPE(content); ok {
				return w, h, true
			}
		case "ispe":
			// ispe is a full box: 4 bytes version/flags, then 4 bytes width, 4 bytes height
			if len(content) >= 12 {
				w := int(binary.BigEndian.Uint32(content[4:8]))
				h := int(binary.BigEndian.Uint32(content[8:12]))
				if w > 0 && h > 0 {
					return w, h, true
				}
			}
		}
		offset += boxSize
	}
	return 0, 0, false
}

// guessMimeTypeFromURL infers the MIME type from the URL.
func guessMimeTypeFromURL(url string) string {
	cleanedURL := url
	if q := strings.Index(cleanedURL, "?"); q != -1 {
		cleanedURL = cleanedURL[:q]
	}

	if slash := strings.LastIndex(cleanedURL, "/"); slash != -1 && slash+1 < len(cleanedURL) {
		last := cleanedURL[slash+1:]
		if dot := strings.LastIndex(last, "."); dot != -1 && dot+1 < len(last) {
			ext := strings.ToLower(last[dot+1:])
			return GetMimeTypeByExtension(ext)
		}
	}

	return "application/octet-stream"
}
