package service

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/gin-gonic/gin"
)

// Failed password sign-ins are limited per account as well as per client IP:
// the IP limit alone lets an attacker who rotates addresses keep guessing one
// account's password (OWASP ASVS 5.0 6.3.1). The key is the resolved account,
// so a username, its email and any spelling the database collation matches
// share one counter. Identifiers that name no account get their own counter,
// which bounds password spraying against them without revealing that the
// account is missing: both kinds are refused the same way. The identifier
// counter, case-folded, also counts the attempts that resolve an account: on
// a case-sensitive database another letter case of a username names no
// account, and without it exhausting that spelling would leave the exact one
// admitted only when it names an account.
//
// A check is reserved before the password is compared, so concurrent guesses
// cannot all pass the limit before any of them is recorded as a failure.
//
// The account counter alone would let anyone who knows a username keep its
// owner out of password sign-in by failing the limit once per window. A
// client that has signed in to the account before, or reset its password,
// holds a signed device cookie for it (OWASP Authentication Cheat Sheet,
// "Slow Down Online Guessing Attacks with Device Cookies"). Its attempts
// count only against that device, so failures from elsewhere never lock it
// out, and a stolen cookie still allows no more guesses than the limit.
var (
	LoginFailureLimit                   = 10
	LoginFailureWindowSeconds     int64 = 15 * 60
	loginFailureMemoryLimiter     common.InMemoryRateLimiter
	loginFailureMemoryLimiterOnce sync.Once
)

// loginReserveScript counts the attempt against every key before it runs.
// A key's window starts at its first counted attempt. A refused attempt is
// counted against no key and returns the seconds until the window that
// refused it ends; an admitted one returns 0.
const loginReserveScript = `
local refused = 0
for _, key in ipairs(KEYS) do
	local count = redis.call('INCR', key)
	if redis.call('TTL', key) < 0 then
		redis.call('EXPIRE', key, ARGV[2])
	end
	if count > tonumber(ARGV[1]) then
		refused = math.max(refused, redis.call('TTL', key), 1)
	end
end
if refused > 0 then
	for _, key in ipairs(KEYS) do
		redis.call('DECR', key)
	end
end
return refused
`

// loginReleaseScript uncounts an admitted attempt whose password was right.
const loginReleaseScript = `
for _, key in ipairs(KEYS) do
	local count = tonumber(redis.call('GET', key) or '0')
	if count > 0 then
		redis.call('DECR', key)
	end
end
return 0
`

// loginDeviceCookieName holds the device cookie: the account ID, the issue
// time and a random device ID, signed with a key derived from SESSION_SECRET.
const (
	loginDeviceCookieName = "supermind_login_device"
	loginDeviceTTL        = 180 * 24 * time.Hour
	loginDeviceCookiePath = "/api/user/login"
)

func loginDeviceSignature(payload string) string {
	return common.GenerateHMACWithKey(authSigningKey("login-device"), payload)
}

// WriteLoginDeviceCookie marks the client as one that has proven it can sign
// in to userID: by completing a sign-in, second factor included, or a
// password reset.
func WriteLoginDeviceCookie(c *gin.Context, userID int) {
	issuedAt := time.Now()
	payload := strconv.Itoa(userID) + "." + strconv.FormatInt(issuedAt.Unix(), 10) + "." + rand.Text()
	// #nosec G124 -- Secure follows SessionCookieSecure, which plain-HTTP deployments disable
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     loginDeviceCookieName,
		Value:    payload + "." + loginDeviceSignature(payload),
		Path:     loginDeviceCookiePath,
		MaxAge:   int(loginDeviceTTL / time.Second),
		Expires:  issuedAt.Add(loginDeviceTTL),
		HttpOnly: true,
		Secure:   common.SessionCookieSecure,
		SameSite: http.SameSiteStrictMode,
	})
}

// LoginDevice returns the device ID of the request's device cookie when the
// cookie is genuine, unexpired and was issued for userID, and "" otherwise.
func LoginDevice(c *gin.Context, userID int) string {
	if userID <= 0 {
		return ""
	}
	raw, err := c.Cookie(loginDeviceCookieName)
	if err != nil {
		return ""
	}
	separator := strings.LastIndexByte(raw, '.')
	if separator < 0 {
		return ""
	}
	payload, signature := raw[:separator], raw[separator+1:]
	if !hmac.Equal([]byte(signature), []byte(loginDeviceSignature(payload))) {
		return ""
	}
	owner, rest, _ := strings.Cut(payload, ".")
	issued, device, _ := strings.Cut(rest, ".")
	issuedAt, err := strconv.ParseInt(issued, 10, 64)
	if err != nil || owner != strconv.Itoa(userID) || device == "" || time.Since(time.Unix(issuedAt, 0)) > loginDeviceTTL {
		return ""
	}
	return device
}

// LoginAttempt is one admitted password check for an account or identifier.
type LoginAttempt struct {
	keys         []string
	reservations []*common.RateLimitReservation
	once         sync.Once
}

// loginFailureKeyPrefix carries a Redis hash tag. One reservation script
// touches the identifier and account counters together, and sharded Redis
// refuses a script whose keys hash to different slots (CROSSSLOT); the
// failure would leave sign-in unthrottled, since a reservation error admits
// the attempt. Sharded Redis hashes only the text inside the first brace pair.
const loginFailureKeyPrefix = "{loginFailure}:"

// loginFailureKeys are the counters an attempt counts against: the
// case-folded identifier, and the account it resolves when it names one.
func loginFailureKeys(userID int, identifier string) []string {
	keys := []string{loginFailureKeyPrefix + "name:" + strings.ToLower(strings.TrimSpace(identifier))}
	if userID > 0 {
		keys = append(keys, loginFailureKeyPrefix+"user:"+strconv.Itoa(userID))
	}
	return keys
}

// BeginLoginAttempt reserves a password check for the account userID, or for
// the submitted identifier when it names no account (userID 0). When the
// limit is reached it returns nil and the number of seconds the client should
// wait. Every admitted attempt must be finished.
func BeginLoginAttempt(userID int, identifier string) (*LoginAttempt, int64) {
	return beginLoginAttempt(loginFailureKeys(userID, identifier))
}

// BeginDeviceLoginAttempt reserves a password check for a client whose device
// cookie LoginDevice accepted. It counts only against that device.
func BeginDeviceLoginAttempt(device string) (*LoginAttempt, int64) {
	return beginLoginAttempt([]string{loginFailureKeyPrefix + "device:" + device})
}

func beginLoginAttempt(keys []string) (*LoginAttempt, int64) {
	if common.RedisEnabled {
		retryAfter, err := common.RDB.Eval(context.Background(), loginReserveScript, keys, LoginFailureLimit, LoginFailureWindowSeconds).Int64()
		if err != nil {
			// The per-IP limit still applies; do not lock everyone out.
			common.SysError(common.LogText("failed to reserve a sign-in attempt: %s", err.Error()))
			return &LoginAttempt{}, 0
		}
		if retryAfter > 0 {
			return nil, retryAfter
		}
		return &LoginAttempt{keys: keys}, 0
	}
	loginFailureMemoryLimiterOnce.Do(func() {
		loginFailureMemoryLimiter.Init(time.Duration(LoginFailureWindowSeconds) * time.Second)
	})
	attempt := &LoginAttempt{keys: keys}
	for _, key := range keys {
		reservation := loginFailureMemoryLimiter.Reserve(key, LoginFailureLimit, LoginFailureWindowSeconds)
		if reservation == nil {
			for _, held := range attempt.reservations {
				held.Complete(false)
			}
			return nil, LoginFailureWindowSeconds
		}
		attempt.reservations = append(attempt.reservations, reservation)
	}
	return attempt, 0
}

// Finish records the outcome of the password check; only failures count.
func (a *LoginAttempt) Finish(failed bool) {
	a.once.Do(func() {
		if a.reservations != nil {
			for _, reservation := range a.reservations {
				reservation.Complete(failed)
			}
			return
		}
		if failed || len(a.keys) == 0 {
			return
		}
		if err := common.RDB.Eval(context.Background(), loginReleaseScript, a.keys).Err(); err != nil {
			common.SysError(common.LogText("failed to release a sign-in attempt: %s", err.Error()))
		}
	})
}
