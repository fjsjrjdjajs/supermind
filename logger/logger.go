package logger

import (
	"context"
	"fmt"
	"io"
	"log"
	"maps"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	loggerINFO  = "INFO"
	loggerWarn  = "WARN"
	loggerError = "ERR"
	loggerDebug = "DEBUG"
)

const maxLogCount = 1000000

var logCount atomic.Uint64
var setupLogLock sync.Mutex
var currentLogPath string
var currentLogPathMu sync.RWMutex
var currentLogFile *os.File

func GetCurrentLogPath() string {
	currentLogPathMu.RLock()
	defer currentLogPathMu.RUnlock()
	return currentLogPath
}

func SetupLogger() {
	if *common.LogDir != "" {
		ok := setupLogLock.TryLock()
		if !ok {
			log.Println(common.LogText("setup log is already working"))
			return
		}
		defer setupLogLock.Unlock()
		logPath := filepath.Join(*common.LogDir, fmt.Sprintf("oneapi-%s.log", time.Now().Format("20060102150405")))
		// #nosec G304 -- the log directory comes from the operator's --log-dir flag
		fd, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
		if err != nil {
			log.Fatal(common.LogText("failed to open log file"))
		}
		currentLogPathMu.Lock()
		oldFile := currentLogFile
		currentLogPath = logPath
		currentLogFile = fd
		currentLogPathMu.Unlock()

		common.LogWriterMu.Lock()
		gin.DefaultWriter = io.MultiWriter(os.Stdout, fd)
		gin.DefaultErrorWriter = io.MultiWriter(os.Stderr, fd)
		if oldFile != nil {
			_ = oldFile.Close()
		}
		common.LogWriterMu.Unlock()
	}
}

func LogInfo(ctx context.Context, msg string) {
	logHelper(ctx, loggerINFO, msg)
}

func LogWarn(ctx context.Context, msg string, args ...any) {
	if len(args) > 0 {
		msg = fmt.Sprintf(msg, args...)
	}
	logHelper(ctx, loggerWarn, msg)
}

func LogError(ctx context.Context, msg string) {
	logHelper(ctx, loggerError, msg)
}

// LogDebug formats msg with common.LogText only when debug logging is on, so
// callers pass the format and its arguments instead of a formatted string.
func LogDebug(ctx context.Context, msg string, args ...any) {
	if common.DebugEnabled {
		logHelper(ctx, loggerDebug, common.LogText(msg, args...))
	}
}

func logHelper(ctx context.Context, level string, msg string) {
	var id any = "SYSTEM"
	if ctx != nil {
		if requestID := ctx.Value(common.RequestIDContextKey); requestID != nil {
			id = requestID
		} else if requestID := ctx.Value(common.RequestIdKey); requestID != nil {
			// *gin.Context resolves string keys from c.Keys.
			id = requestID
		}
	}
	now := time.Now()
	common.LogWriterMu.RLock()
	writer := gin.DefaultErrorWriter
	if level == loggerINFO {
		writer = gin.DefaultWriter
	}
	_, _ = fmt.Fprintf(writer, "[%s] %v | %s | %s \n", level, now.Format("2006/01/02 - 15:04:05"), id, msg)
	common.LogWriterMu.RUnlock()
	if logCount.Add(1)%maxLogCount == 0 {
		gopool.Go(SetupLogger)
	}
}

// LogQuota formats a quota for a server log line.
func LogQuota(quota int) string {
	// Format quota using the configured display type.
	q := float64(quota)
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeCustom:
		usd := q / common.QuotaPerUnit
		rate := operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate
		symbol := operation_setting.GetGeneralSetting().CustomCurrencySymbol
		if symbol == "" {
			symbol = "¤"
		}
		if rate <= 0 {
			rate = 1
		}
		v := usd * rate
		return common.LogText("%s%.6f quota", symbol, v)
	case operation_setting.QuotaDisplayTypeTokens:
		return common.LogText("%d quota points", quota)
	default: // USD
		return common.LogText("＄%.6f quota", q/common.QuotaPerUnit)
	}
}

func FormatQuota(quota int) string {
	q := float64(quota)
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeCustom:
		usd := q / common.QuotaPerUnit
		rate := operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate
		symbol := operation_setting.GetGeneralSetting().CustomCurrencySymbol
		if symbol == "" {
			symbol = "¤"
		}
		if rate <= 0 {
			rate = 1
		}
		v := usd * rate
		return fmt.Sprintf("%s%.6f", symbol, v)
	case operation_setting.QuotaDisplayTypeTokens:
		return fmt.Sprintf("%d", quota)
	default:
		return fmt.Sprintf("＄%.6f", q/common.QuotaPerUnit)
	}
}

// QuotaMessage builds a web console message whose quotas are amounts of money.
// Each one fills its placeholder with FormatQuota text, for the stored English
// content and API callers, and stays raw in Message.Quotas, which the web
// console formats in its display currency.
func QuotaMessage(key string, params map[string]any, quotas map[string]int) *common.Message {
	merged := make(map[string]any, len(params)+len(quotas))
	maps.Copy(merged, params)
	// Use a consistent rate, currency and symbol throughout the message.
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	for name, quota := range quotas {
		merged[name] = FormatQuota(quota)
	}
	return &common.Message{Key: key, Params: merged, Quotas: quotas}
}

// WalletOperationLimitMessage carries the raw limit so the console can
// display it in the same units as the amount field.
func WalletOperationLimitMessage(limit int) *common.Message {
	return QuotaMessage("The maximum amount per operation is {{amount}}.", nil, map[string]int{
		"amount": limit,
	})
}

// WalletOrderLimitMessage is for orders entered as a count of USD units.
// If the nominal maximum falls between wallet units, converting the rounded
// credit back to dollars would advertise a different boundary.
func WalletOrderLimitMessage(unitsPerUSD float64) *common.Message {
	limit := common.WalletOperationLimitForRate(unitsPerUSD)
	if float64(limit)/common.MaxWalletOperationUSD != unitsPerUSD {
		return common.NewMessage("Must be at most {{max}}", map[string]any{"max": common.MaxWalletOperationUSD})
	}
	return WalletOperationLimitMessage(limit)
}

// LogJson is for tests only.
func LogJson(ctx context.Context, msg string, obj any) {
	if !common.DebugEnabled {
		return
	}
	jsonStr, err := common.Marshal(obj)
	if err != nil {
		LogError(ctx, common.LogText("json marshal failed: %s", err.Error()))
		return
	}
	LogDebug(ctx, "%s | %s", msg, jsonStr)
}
