package common

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"
)

// DiskCacheType identifies the kind of data stored in a cache file.
type DiskCacheType string

const (
	DiskCacheTypeBody DiskCacheType = "body" // Request body cache.
	DiskCacheTypeFile DiskCacheType = "file" // File data cache.
)

// Shared cache directory name.
const diskCacheDir = "supermind-body-cache"

// GetDiskCacheDir returns the shared disk cache directory.
// Recompute it on each call to pick up configuration changes.
func GetDiskCacheDir() string {
	cachePath := GetDiskCachePath()
	if cachePath == "" {
		cachePath = os.TempDir()
	}
	return filepath.Join(cachePath, diskCacheDir)
}

// EnsureDiskCacheDir creates the cache directory if needed.
func EnsureDiskCacheDir() error {
	dir := GetDiskCacheDir()
	return os.MkdirAll(dir, 0750)
}

// A slow upload or a retry can outlive the cleanup grace period. Protect
// each path from creation through the last use by this process.
var activeDiskCacheFiles sync.Map

func discardDiskCacheFile(path string) {
	_ = os.Remove(path)
	activeDiskCacheFiles.Delete(path)
}

// ReleaseDiskCacheFile ends ownership of a previously counted file.
func ReleaseDiskCacheFile(path string, size int64) {
	if _, owned := activeDiskCacheFiles.LoadAndDelete(path); owned {
		DecrementDiskFiles(size)
	}
}

// CreateDiskCacheFile creates a disk cache file for the specified cache type (body or file).
// It returns the path and the open file. Discard failed writes and call
// ReleaseDiskCacheFile after removing a successfully cached file.
func CreateDiskCacheFile(cacheType DiskCacheType) (string, *os.File, error) {
	if err := EnsureDiskCacheDir(); err != nil {
		return "", nil, fmt.Errorf("failed to create cache directory: %w", err)
	}

	dir := GetDiskCacheDir()
	filename := fmt.Sprintf("%s-%s-%d.tmp", cacheType, uuid.New().String()[:8], time.Now().UnixNano())
	filePath := filepath.Join(dir, filename)

	// #nosec G304 -- the name is generated in the configured cache directory
	file, err := os.OpenFile(filePath, os.O_CREATE|os.O_RDWR|os.O_EXCL, 0600)
	if err != nil {
		return "", nil, fmt.Errorf("failed to create cache file: %w", err)
	}

	activeDiskCacheFiles.Store(filePath, struct{}{})
	return filePath, file, nil
}

// WriteDiskCacheFile writes data to a cache file and returns its path.
func WriteDiskCacheFile(cacheType DiskCacheType, data []byte) (string, error) {
	filePath, file, err := CreateDiskCacheFile(cacheType)
	if err != nil {
		return "", err
	}

	_, err = file.Write(data)
	if err != nil {
		_ = file.Close()
		discardDiskCacheFile(filePath)
		return "", fmt.Errorf("failed to write cache file: %w", err)
	}

	if err := file.Close(); err != nil {
		discardDiskCacheFile(filePath)
		return "", fmt.Errorf("failed to close cache file: %w", err)
	}

	return filePath, nil
}

// WriteDiskCacheFileString writes a string to a disk cache file.
func WriteDiskCacheFileString(cacheType DiskCacheType, data string) (string, error) {
	return WriteDiskCacheFile(cacheType, []byte(data))
}

// CleanupOldDiskCacheFiles removes inactive cache files older than maxAge.
func CleanupOldDiskCacheFiles(maxAge time.Duration) error {
	dir := GetDiskCacheDir()

	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil // Nothing to clean up if the directory does not exist.
		}
		return err
	}

	var firstErr error
	now := time.Now()
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if _, active := activeDiskCacheFiles.Load(path); active || now.Sub(info.ModTime()) <= maxAge {
			continue
		}
		// Abandoned files were never counted by the current process.
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// ShouldUseDiskCache reports whether the data should be cached on disk.
func ShouldUseDiskCache(dataSize int64) bool {
	if !IsDiskCacheEnabled() {
		return false
	}
	threshold := GetDiskCacheThresholdBytes()
	if dataSize < threshold {
		return false
	}
	return IsDiskCacheAvailable(dataSize)
}
