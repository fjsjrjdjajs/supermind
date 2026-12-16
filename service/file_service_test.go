package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLoadFileSourceCachesCompleteAttachmentAndMIME(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	t.Cleanup(func() { CleanupFileSources(c) })
	prefix := strings.Repeat("A", 128)
	for _, tc := range []struct{ suffix, mime string }{
		{"AAAA", "application/octet-stream"}, {"BBBB", "application/octet-stream"}, {"AAAA", "text/plain"},
	} {
		data := prefix + tc.suffix
		cached, err := LoadFileSource(c, types.NewBase64FileSource(data, tc.mime))
		require.NoError(t, err)
		got, err := cached.GetBase64Data()
		require.NoError(t, err)
		assert.Equal(t, data, got)
		assert.Equal(t, tc.mime, cached.MimeType)
	}
}

// One relay request cannot make the gateway download more than maxRemoteMediaURLsPerRequest
// remote media URLs; the excess is a 400 the relay does not retry on another channel.
func TestCountRequestTokenCapsRemoteMediaDownloadsPerRequest(t *testing.T) {
	require.NoError(t, i18n.Init())
	fetchSetting := system_setting.GetFetchSetting()
	originalFetchSetting := *fetchSetting
	originalGetMediaToken, originalGetMediaTokenNotStream := constant.GetMediaToken, constant.GetMediaTokenNotStream
	originalMaxFileDownloadMB := constant.MaxFileDownloadMB
	t.Cleanup(func() {
		*fetchSetting = originalFetchSetting
		constant.GetMediaToken, constant.GetMediaTokenNotStream = originalGetMediaToken, originalGetMediaTokenNotStream
		constant.MaxFileDownloadMB = originalMaxFileDownloadMB
		InitHttpClient()
	})
	fetchSetting.EnableSSRFProtection = false
	constant.GetMediaToken, constant.GetMediaTokenNotStream = true, true
	constant.MaxFileDownloadMB = 1
	InitHttpClient()

	var downloads atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		downloads.Add(1)
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("media"))
	}))
	t.Cleanup(server.Close)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	t.Cleanup(func() { CleanupFileSources(c) })
	info := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI, IsStream: true}
	countFiles := func(urls ...string) error {
		meta := &types.TokenCountMeta{TokenType: types.TokenTypeTokenizer}
		for _, url := range urls {
			meta.Files = append(meta.Files, &types.FileMeta{FileType: types.FileTypeFile, Source: types.NewURLFileSource(url)})
		}
		_, err := CountRequestToken(c, meta, info)
		return err
	}

	urls := make([]string, 0, maxRemoteMediaURLsPerRequest)
	for i := range maxRemoteMediaURLsPerRequest {
		urls = append(urls, fmt.Sprintf("%s/media/%d", server.URL, i))
	}
	// Repeating a URL reuses the request's download instead of counting it again.
	require.NoError(t, countFiles(append(urls, urls[0])...))
	assert.EqualValues(t, maxRemoteMediaURLsPerRequest, downloads.Load())

	err := countFiles(server.URL + "/media/one-too-many")
	require.Error(t, err)
	var apiErr *types.SuperMindError
	require.True(t, errors.As(err, &apiErr), "cap error must stay a SuperMindError: %v", err)
	assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
	assert.Equal(t, types.ErrorCodeInvalidRequest, apiErr.GetErrorCode())
	assert.True(t, types.IsSkipRetryError(apiErr))
	assert.EqualValues(t, maxRemoteMediaURLsPerRequest, downloads.Load())
}

// The remote media of one relay request may total at most MAX_FILE_DOWNLOAD_MB: files that
// each fit the per-file limit but together exceed it fail with a 400 that is not retried.
func TestLoadFileSourceCapsRemoteMediaBytesPerRequest(t *testing.T) {
	require.NoError(t, i18n.Init())
	fetchSetting := system_setting.GetFetchSetting()
	originalFetchSetting := *fetchSetting
	originalMaxFileDownloadMB := constant.MaxFileDownloadMB
	t.Cleanup(func() {
		*fetchSetting = originalFetchSetting
		constant.MaxFileDownloadMB = originalMaxFileDownloadMB
		InitHttpClient()
	})
	fetchSetting.EnableSSRFProtection = false
	constant.MaxFileDownloadMB = 1
	InitHttpClient()

	payload := make([]byte, 600*1024)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/pdf")
		_, _ = w.Write(payload)
	}))
	t.Cleanup(server.Close)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	t.Cleanup(func() { CleanupFileSources(c) })

	first, err := LoadFileSource(c, types.NewURLFileSource(server.URL+"/a.pdf"))
	require.NoError(t, err)
	assert.EqualValues(t, len(payload), first.Size)

	_, err = LoadFileSource(c, types.NewURLFileSource(server.URL+"/b.pdf"))
	require.Error(t, err)
	var apiErr *types.SuperMindError
	require.True(t, errors.As(err, &apiErr), "budget error must stay a SuperMindError: %v", err)
	assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
	assert.Equal(t, types.ErrorCodeInvalidRequest, apiErr.GetErrorCode())
	assert.True(t, types.IsSkipRetryError(apiErr))

	// The first file stays usable: loading it again reuses the request's copy.
	again, err := LoadFileSource(c, types.NewURLFileSource(server.URL+"/a.pdf"))
	require.NoError(t, err)
	assert.Same(t, first, again)
}

// A download through the worker logs the URL with its query values masked,
// as a direct download does: signed object-store URLs carry credentials.
func TestWorkerDownloadMasksSignedURL(t *testing.T) {
	oldWorker, oldAllowHTTP := system_setting.WorkerUrl, system_setting.WorkerAllowHttpImageRequestEnabled
	system_setting.WorkerUrl, system_setting.WorkerAllowHttpImageRequestEnabled = "http://127.0.0.1:1/worker", false
	t.Cleanup(func() {
		system_setting.WorkerUrl, system_setting.WorkerAllowHttpImageRequestEnabled = oldWorker, oldAllowHTTP
	})
	var logged bytes.Buffer
	common.LogWriterMu.Lock()
	oldWriter := gin.DefaultWriter
	gin.DefaultWriter = &logged
	common.LogWriterMu.Unlock()
	t.Cleanup(func() {
		common.LogWriterMu.Lock()
		gin.DefaultWriter = oldWriter
		common.LogWriterMu.Unlock()
	})

	// The worker accepts https only, so this URL is rejected without network I/O.
	const signedURL = "http://bucket.example.com/x.png?X-Amz-Signature=SECRETSIG123&X-Amz-Security-Token=SECRETTOKEN456"
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	_, err := loadFromURL(c, signedURL)
	require.Error(t, err)

	assert.Contains(t, logged.String(), "downloading file from worker: http://bucket.example.com/x.png?")
	for _, secret := range []string{"SECRETSIG123", "SECRETTOKEN456"} {
		assert.NotContains(t, logged.String(), secret)
		assert.NotContains(t, err.Error(), secret)
	}

	// A direct download that fails in the HTTP client returns a generic error and
	// logs the cause, which names the URL, without the query values.
	system_setting.WorkerUrl = ""
	fetchSetting := system_setting.GetFetchSetting()
	originalFetchSetting := *fetchSetting
	t.Cleanup(func() {
		*fetchSetting = originalFetchSetting
		InitHttpClient()
	})
	fetchSetting.EnableSSRFProtection = false
	InitHttpClient()
	closed := httptest.NewServer(http.NotFoundHandler())
	closed.Close()
	_, err = loadFromURL(c, closed.URL+"/x.png?X-Amz-Signature=SECRETSIG123&X-Amz-Security-Token=SECRETTOKEN456")
	require.ErrorIs(t, err, ErrDownloadFailed)
	assert.NotContains(t, err.Error(), "dial tcp")
	assert.Contains(t, logged.String(), `/x.png?X-Amz-Security-Token=***&X-Amz-Signature=***\": dial tcp`)
	for _, secret := range []string{"SECRETSIG123", "SECRETTOKEN456"} {
		assert.NotContains(t, err.Error(), secret)
		assert.NotContains(t, logged.String(), secret)
	}

	// A redirect the SSRF rules block names its target without the query.
	configureSSRFTestFetchSetting(t)
	redirect := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/x.png?X-Amz-Signature=SECRETSIG123&X-Amz-Security-Token=SECRETTOKEN456", nil)
	for _, check := range []func(*http.Request, []*http.Request) error{checkProtectedFetchRedirect, CheckRedirectTarget} {
		err := check(redirect, nil)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "/x.png?X-Amz-Security-Token=***&X-Amz-Signature=*** blocked: private IP address not allowed")
		for _, secret := range []string{"SECRETSIG123", "SECRETTOKEN456"} {
			assert.NotContains(t, err.Error(), secret)
		}
	}
}

func TestWorkerDownloadStopsWithRequestContext(t *testing.T) {
	workerReached, release := make(chan struct{}), make(chan struct{})
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(workerReached)
		// A worker that does not answer, like a target trickling its body.
		select {
		case <-r.Context().Done():
		case <-release:
		}
	}))
	t.Cleanup(worker.Close)
	t.Cleanup(func() { close(release) })
	oldClient := httpClient
	httpClient = worker.Client()
	oldWorker := system_setting.WorkerUrl
	system_setting.WorkerUrl = worker.URL
	fetchSetting := system_setting.GetFetchSetting()
	originalFetchSetting := *fetchSetting
	fetchSetting.EnableSSRFProtection = false
	t.Cleanup(func() {
		httpClient = oldClient
		system_setting.WorkerUrl = oldWorker
		*fetchSetting = originalFetchSetting
	})

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		<-workerReached
		cancel()
	}()
	done := make(chan error, 1)
	go func() {
		resp, err := DoDownloadRequest(ctx, "https://media.example.com/x.png")
		if resp != nil {
			_ = resp.Body.Close()
		}
		done <- err
	}()
	select {
	case err := <-done:
		require.ErrorIs(t, err, context.Canceled)
	case <-time.After(5 * time.Second):
		t.Fatal("the worker download kept running after the client request ended")
	}
}

// heifBox encodes one ISOBMFF box with a 32-bit size header.
func heifBox(boxType string, payload []byte) []byte {
	box := binary.BigEndian.AppendUint32(nil, uint32(8+len(payload)))
	return append(append(box, boxType...), payload...)
}

func TestParseHEIFDimensionsRejectsOversizedBoxes(t *testing.T) {
	ispe := heifBox("ispe", []byte{0, 0, 0, 0, 0, 0, 0x01, 0x40, 0, 0, 0, 0xf0})
	meta := heifBox("meta", append([]byte{0, 0, 0, 0}, heifBox("iprp", heifBox("ipco", ispe))...))
	valid := append(heifBox("ftyp", []byte("heic")), meta...)
	width, height, ok := parseHEIFDimensions(valid)
	require.True(t, ok)
	assert.Equal(t, 320, width)
	assert.Equal(t, 240, height)

	// A 64-bit box size past the data must be rejected, including sizes whose
	// sum with the offset wraps past the int range and sizes beyond it.
	for _, extended := range []uint64{math.MaxInt64, math.MaxInt64 - 11, 1 << 63, 1<<64 - 1} {
		box := binary.BigEndian.AppendUint32(nil, 1)
		box = append(box, "meta"...)
		box = binary.BigEndian.AppendUint64(box, extended)
		data := append(heifBox("ftyp", []byte("heic")), append(box, make([]byte, 16)...)...)
		assert.NotPanics(t, func() {
			_, _, ok := parseHEIFDimensions(data)
			assert.False(t, ok)
		}, "extended size %d", extended)
	}
}

func TestConcurrentFileSourceLoads(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, MaxSizeMB: 16, Path: t.TempDir()})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	t.Cleanup(func() { CleanupFileSources(c) })
	const count = 64
	shared := types.NewBase64FileSource("YWJj", "text/plain")
	var results [count]*types.CachedFileData
	var errs [count]error
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range count {
		wg.Go(func() {
			<-start
			results[i], errs[i] = LoadFileSource(c, shared)
			if errs[i] == nil {
				_, errs[i] = LoadFileSource(c, types.NewBase64FileSource(fmt.Sprintf("%04d", i), "text/plain"))
			}
		})
	}
	close(start)
	wg.Wait()
	for i := range count {
		require.NoError(t, errs[i])
		require.NotNil(t, results[i])
		assert.Same(t, results[0], results[i])
	}
	files, err := os.ReadDir(common.GetDiskCacheDir())
	require.NoError(t, err)
	require.Len(t, files, count+1)
	CleanupFileSources(c)
	files, err = os.ReadDir(common.GetDiskCacheDir())
	require.NoError(t, err)
	assert.Empty(t, files)
}

func TestConcurrentImageMetadataFromGenericAttachment(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	t.Cleanup(func() { CleanupFileSources(c) })
	const gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
	a := types.NewBase64FileSource(gif, "application/octet-stream")
	b := types.NewBase64FileSource(gif, "application/octet-stream")
	first, err := LoadFileSource(c, a)
	require.NoError(t, err)
	second, err := LoadFileSource(c, b)
	require.NoError(t, err)
	require.Same(t, first, second)
	var wg sync.WaitGroup
	for _, src := range []types.FileSource{a, b} {
		wg.Go(func() {
			cfg, format, err := GetImageConfig(c, src)
			assert.NoError(t, err)
			assert.Equal(t, "gif", format)
			assert.Equal(t, 1, cfg.Width)
			assert.Equal(t, 1, cfg.Height)
		})
	}
	wg.Wait()
}

func TestDiskAttachmentSurvivesCleanupUntilRequestEnds(t *testing.T) {
	previous := common.GetDiskCacheConfig()
	t.Cleanup(func() { common.SetDiskCacheConfig(previous) })
	common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, MaxSizeMB: 16, Path: t.TempDir()})
	before := common.GetDiskCacheStats()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	t.Cleanup(func() { CleanupFileSources(c) })
	source := types.NewBase64FileSource("YWJj", "text/plain")
	cache, err := LoadFileSource(c, source)
	require.NoError(t, err)
	require.True(t, cache.IsDisk())
	dir := common.GetDiskCacheDir()
	files, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, files, 1)
	path := filepath.Join(dir, files[0].Name())
	old := time.Now().Add(-time.Hour)
	require.NoError(t, os.Chtimes(path, old, old))
	require.NoError(t, common.CleanupOldDiskCacheFiles(10*time.Minute))
	data, err := cache.GetBase64Data()
	require.NoError(t, err)
	assert.Equal(t, "YWJj", data)
	CleanupFileSources(c)
	assert.NoFileExists(t, path)
	after := common.GetDiskCacheStats()
	assert.Equal(t, before.ActiveDiskFiles, after.ActiveDiskFiles)
	assert.Equal(t, before.CurrentDiskUsageBytes, after.CurrentDiskUsageBytes)
}
