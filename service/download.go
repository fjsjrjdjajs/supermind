package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/system_setting"
)

// WorkerRequest describes a request sent through a worker.
type WorkerRequest struct {
	URL     string            `json:"url"`
	Key     string            `json:"key"`
	Method  string            `json:"method,omitempty"`
	Headers map[string]string `json:"headers,omitempty"`
	Body    json.RawMessage   `json:"body,omitempty"`
}

// DoWorkerRequest sends a request through a worker. ctx bounds the whole
// exchange, so the caller's cancellation or deadline also stops the worker call.
func DoWorkerRequest(ctx context.Context, req *WorkerRequest) (*http.Response, error) {
	if !system_setting.EnableWorker() {
		return nil, fmt.Errorf("worker not enabled")
	}
	if !system_setting.WorkerAllowHttpImageRequestEnabled && !strings.HasPrefix(req.URL, "https") {
		return nil, fmt.Errorf("only support https url")
	}

	// Validate the target URL to prevent SSRF.
	fetchSetting := system_setting.GetFetchSetting()
	if err := common.ValidateURLWithFetchSetting(req.URL, fetchSetting.EnableSSRFProtection, fetchSetting.AllowPrivateIp, fetchSetting.DomainFilterMode, fetchSetting.IpFilterMode, fetchSetting.DomainList, fetchSetting.IpList, fetchSetting.AllowedPorts, fetchSetting.ApplyIPFilterForDomain); err != nil {
		return nil, fmt.Errorf("request reject: %v", err)
	}

	workerUrl := system_setting.WorkerUrl
	if !strings.HasSuffix(workerUrl, "/") {
		workerUrl += "/"
	}

	// Serialize the worker request.
	workerPayload, err := common.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal worker payload: %v", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, workerUrl, bytes.NewReader(workerPayload))
	if err != nil {
		return nil, fmt.Errorf("failed to create worker request: %v", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	return GetHttpClient().Do(httpReq)
}

// DoDownloadRequest fetches a user-supplied URL. ctx should be the client
// request's context so a disconnect stops the download.
func DoDownloadRequest(ctx context.Context, originUrl string, reason ...string) (resp *http.Response, err error) {
	if system_setting.EnableWorker() {
		common.SysLog(common.LogText("downloading file from worker: %s, reason: %s", common.MaskSensitiveInfo(originUrl), strings.Join(reason, ", ")))
		req := &WorkerRequest{
			URL: originUrl,
			Key: system_setting.WorkerValidKey,
		}
		return DoWorkerRequest(ctx, req)
	} else {
		// Validate the target URL before fetching it directly.
		if err := ValidateSSRFProtectedFetchURL(originUrl); err != nil {
			return nil, fmt.Errorf("request reject: %v", err)
		}

		common.SysLog(common.LogText("downloading from origin: %s, reason: %s", common.MaskSensitiveInfo(originUrl), strings.Join(reason, ", ")))
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, originUrl, nil)
		if err != nil {
			return nil, err
		}
		resp, err = GetSSRFProtectedHTTPClient().Do(req)
		// The client's error names the URL, whose query can carry signed credentials.
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			urlErr.URL = common.MaskSensitiveInfo(urlErr.URL)
		}
		return resp, err
	}
}
