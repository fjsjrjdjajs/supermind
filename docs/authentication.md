# User authentication and login sessions

The panel uses short-lived access tokens, an HttpOnly refresh cookie and server-side login sessions. Panel requests no longer rely on Gin sessions or require the `New-Api-User` header.

## Authentication model

- The access token is a JWT valid for 15 minutes. The browser stores it only in memory and sends it as `Authorization: Bearer <token>`.
- The refresh token is a random opaque value valid for up to 30 days. The browser holds it only in an `HttpOnly`, `SameSite=Strict` cookie. The server stores only an HMAC digest and rotates the token on every refresh.
- `supermind_has_session` is a hint that the server has issued a refresh cookie. Its value is always `1`; it has `Path=/` and is readable by JavaScript. It is set, cleared and expires with the refresh cookie. It contains no credential and never establishes identity. Forging it only triggers a refresh that will fail. The hint is needed because a page at `/` cannot inspect the refresh cookie, which is both `HttpOnly` and scoped to `Path=/api/user/auth`. Without it, every anonymous cold start would make a refresh request that returns 401 and counts against the IP's session refresh rate limit.
- `user_sessions` records the device, IP, login method, last activity, expiration and revocation status. The database is authoritative; how quickly revocation propagates depends on the Redis topology below.
- Security-related changes to a user's password, status, role or authentication factors increment `auth_version` and invalidate earlier login sessions. A subscription-driven group upgrade or downgrade refreshes the authorization cache without signing out any device.
- Redis caches user authentication and login session snapshots. Version checks and revocation markers prevent stale cache entries from restoring access. Session snapshots have a short TTL based on `SYNC_FREQUENCY`. A cache miss, or running without Redis, falls back to database validation.

`SESSION_SECRET` derives separate keys for access tokens, security proofs, refresh token digests and AuthFlow digests. In production and multi-node deployments, configure the same high-entropy random value on every node. Changing it invalidates all current logins, temporary authentication flows and security proofs.

## Multi-node Redis topology

All nodes must share the same primary database. The database is authoritative for login sessions, per-account active session limits and issuance-window counts, so the limits apply across application nodes. The Redis session hash, including `revoking` and `revoked` markers, is only a cache. Its TTL is the shorter of the session's remaining lifetime and the effective `SYNC_FREQUENCY`, which defaults to `60` seconds and falls back to that value if invalid. Reads do not extend the TTL. After expiry the server looks up the SID in the database. A delayed write of an active snapshot can use only the TTL remaining since the database read; it cannot restart a full cache period after a revocation marker expires.

| Redis deployment | Session state propagation | Rate limits |
| --- | --- | --- |
| Shared Redis | Normal revocations and version updates propagate immediately through the shared cache. | All nodes share the Redis rate limit. |
| Separate Redis per node | Each node converges when its session cache expires and it reads the database, within the effective `SYNC_FREQUENCY`. During a version change, a node with stale data may briefly return 401 for a new token. | Each node counts independently. The cluster limit can be roughly the per-node threshold multiplied by the number of nodes. |
| No Redis | Every session check reads the database. | Each node uses its own in-memory limiter. |

A larger `SYNC_FREQUENCY` allows data to stay stale longer with separate Redis instances. A smaller value increases database reads for each active SID on each node. At the default setting, a continuously active session adds at most about one primary-key lookup per node every 60 seconds. With shared Redis, revocation markers and version updates still propagate immediately.

Every node must use the same `SESSION_SECRET`. Nodes sharing Redis must also use the same `CRYPTO_SECRET` so their cache key digests match. The staleness bound applies only to login session authentication; rate limits and other Redis caches still depend on the topology.

## Browser API

Successful password, 2FA, passkey, OAuth, WeChat and Telegram logins all return the same response format:

```json
{
  "success": true,
  "data": {
    "access_token": "...",
    "token_type": "Bearer",
    "access_expires_at": 1730000000,
    "user": {},
    "session": {
      "sid": "...",
      "current": true,
      "login_method": "password",
      "ip": "...",
      "user_agent": "...",
      "created_at": 1730000000,
      "last_active_at": 1730000000,
      "expires_at": 1732592000
    }
  }
}
```

| Endpoint | Authentication | Purpose |
| --- | --- | --- |
| `POST /api/user/auth/refresh` | Refresh cookie; Origin check in Secure mode | Rotate the refresh token and issue a new access token. |
| `POST /api/user/auth/logout` | Refresh cookie; Origin check in Secure mode; may also include a bearer token | Revoke the current login session and clear the cookies. |
| `GET /api/user/sessions` | Bearer | List up to 100 valid sessions for the current authentication version, current session first. |
| `DELETE /api/user/sessions/:sid` | Bearer | Revoke the specified session, which can be the current session. |
| `POST /api/user/sessions/revoke-others` | Bearer | Revoke all sessions except the current one. |

A client with a session in memory should send `X-Auth-Session: <sid>` on refresh and logout requests. If the refresh cookie belongs to a different SID, both endpoints return `409 AUTH_SESSION_MISMATCH` without rotating, revoking or clearing any session. Before retrying logout, discard the tab's stale SID and refresh to recover the session associated with the cookie. A cold-start client with no session in memory may omit the header.

If concurrent requests use the same refresh token, deterministic rotation recreates the same successor token. Browser tabs stay signed in even if the first successful response is lost. Reuse of the immediately preceding token after a short grace period revokes its session. Older unrecognized tokens and random tokens are rejected without revoking a session.

The frontend uses Web Locks to serialize refreshes within a browser profile. BroadcastChannel (or `storage` events when unavailable) synchronizes only session identifiers and login/logout events. Neither kind of token is sent in cross-tab messages or persisted to Web Storage.

The frontend tracks cold-start state separately from login state. After a temporary network or server failure, a later navigation can retry the refresh. The client records a confirmed anonymous state only when the server determines the refresh cookie is invalid. If the in-memory SID differs from the cookie's SID, the client clears the stale identity and retries once without the old SID.

On a public page, a cold start first checks `supermind_has_session`. If there is no hint and no in-memory identity, the page skips the refresh and renders anonymously. The client does **not** record this as a confirmed anonymous state. Protected routes and login pages make authentication-dependent redirects: they ignore the hint and always check with the server when memory is empty. A user with a valid refresh cookie but no hint (for instance, a session predating the hint or a browser that cleared only `/` site data) appears anonymous on a public page, then recovers the session on either kind of route without entering a password. If server-side revocation leaves a stale hint, the next refresh returns 401 and clears the hint in the same response, so only one request is wasted.

## Session issuance limits and retention

All login methods share the same issuance path, which enforces two account-level limits:

- `USER_SESSION_ACTIVE_LIMIT` (default `50`): Maximum unexpired active sessions per user. A new login at the limit returns `409 AUTH_SESSION_LIMIT`.
- `USER_SESSION_ISSUANCE_LIMIT` (default `100`) and `USER_SESSION_ISSUANCE_WINDOW_SECONDS` (default `86400`): Count all sessions created by the user within the window, including revoked sessions and sessions from earlier authentication versions. At the limit, issuance returns `429 AUTH_SESSION_ISSUANCE_LIMIT`.

The two counts and the insert do not share a cross-database lock. Highly concurrent logins may slightly exceed a limit, but a failed count prevents issuance. Accounts already above the active limit at upgrade keep their existing sessions. The limit applies only when issuing a new session.

`USER_SESSION_REVOKED_RETENTION_DAYS` (default `7`) controls how long revoked rows are retained for audit. Since issuance counts depend on rows remaining in the window, the issuance window cannot exceed the retention period. If configured longer, the server warns at startup and caps the effective window at the retention period to avoid undercounting.

Scheduled cleanup does not delete an expired row if its `created_at` is still within the effective issuance window. Revoked rows also remain until their retention period has passed. This keeps cleanup from weakening the issuance limit or shortening audit retention when the configured window grows.

The active count includes residual active rows with an obsolete `user_auth_version`, while the device list shows only the current version. If you encounter `AUTH_SESSION_LIMIT`, use **Revoke other sessions** on a device that is still signed in: this also clears active rows from earlier versions that are missing from the list. If no device is available, a password reset revokes all sessions. Resetting the password does not clear the issuance-window count.

Only the master node runs hourly batch cleanup of expired sessions and revoked sessions past retention. `USER_SESSION_HOURLY_ALERT_THRESHOLD` (default `5000`) logs a warning when global issuance over the last hour is unusually high; it never blocks site-wide login.

## Origin checks on refresh and logout

Origin protection for refresh and logout follows the refresh cookie's Secure setting:

- If `SESSION_COOKIE_SECURE` is unset or `false`, the refresh cookie works over local HTTP, OriginGuard is disabled for refresh and logout, and `SESSION_COOKIE_TRUSTED_URL` must be unset. This allows Rsbuild/Vite development proxies on different `http://localhost` ports to forward requests. Use this mode only in trusted local development; do not expose it publicly.
- With `SESSION_COOKIE_SECURE=true`, the refresh cookie is sent only over HTTPS and strict OriginGuard is enabled. `POST /api/user/auth/refresh` and `POST /api/user/auth/logout` check the browser's `Origin`. If `Origin` is absent, only a single valid `Referer` is accepted as a fallback. Allowed origins are the request's own exact origin and those explicitly configured in `SESSION_COOKIE_TRUSTED_URL`.

Secure mode does not trust a client-supplied `X-Forwarded-Proto` for this check. If a reverse proxy terminates TLS, explicitly include the panel's public HTTPS origin in `SESSION_COOKIE_TRUSTED_URL`.

`SESSION_COOKIE_TRUSTED_URL` lists trusted origins for the cookie-based refresh and logout endpoints. It is not a CORS allowlist:

- Set it only with `SESSION_COOKIE_SECURE=true`; separate multiple entries with commas.
- Each entry must be an exact HTTPS origin, such as `https://panel.example.com` or `https://panel.example.com:8443`.
- Wildcards, paths, queries, user information and domain suffix matching are not allowed.
- This setting does not change CORS for the relay, the legacy billing dashboard, `/api/usage/token` or `/api/log/token`. Browsers can continue to call the relay directly using an `sk-` key.

Local HTTP development (OriginGuard disabled):

```env
SESSION_SECRET=<local-random-value>
SESSION_COOKIE_SECURE=false
# Leave SESSION_COOKIE_TRUSTED_URL unset
```

Production HTTPS (OriginGuard enabled):

```env
SESSION_SECRET=<high-entropy-random-value>
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://panel.example.com,https://admin.example.com
```

## Trusted proxies and IP rate limits

Gin normally trusts client IP headers from all proxies. The gateway supports three `TRUSTED_PROXIES` configurations for common reverse-proxy setups and direct public connections:

- Unset, empty or whitespace only: trust only `127.0.0.0/8` and `::1`, and log a startup warning. This covers a reverse proxy on the same host. Forwarded headers such as `X-Forwarded-For` are ignored for every other peer, including private addresses: Docker's published ports and other machines on the network reach the server from them. Behind a proxy container or a load balancer, list its address, or every client appears as the proxy and shares its IP rate limits.
- `TRUSTED_PROXIES=none`: case-insensitive and must be used alone. No proxies are trusted and `ClientIP()` uses only the TCP peer's address.
- Any other nonempty value: a comma-separated list of proxy IPs or CIDRs that replaces the defaults. Specify the reverse proxies' own addresses, not client subnets. An invalid CIDR, an empty list or combining `none` with another entry prevents startup.

Gin reads client IP headers only when the direct peer is trusted. It scans the forwarded chain from right to left for the first untrusted address. In a typical Nginx `$proxy_add_x_forwarded_for` chain, the public client's address therefore takes precedence over any spoofed prefix to its left. A trusted range should hold only proxies: any other machine or container that reaches the application directly from it can supply false client IP headers. List the exact proxy addresses rather than whole private ranges.

The Redis rate limiter uses an atomic Lua fixed window instead of the old approximate sliding window backed by a Redis list. Each side of a window boundary can admit the full limit, so a short burst can reach roughly twice the configured value (about 40 requests for a limit of 20 per 20 minutes). Account-level session and issuance limits still bound database growth. Strict suppression of boundary bursts would require a separate migration to a sorted-set (ZSET) sliding window.

Per-user limits on successful model requests still use the Redis list approximation, but timestamps are now written in UTC. During a rolling upgrade, local-time strings from old nodes and UTC strings from new nodes have the same format, so requests may be incorrectly allowed or denied for one model rate-limit window. This resolves after all nodes have upgraded and a full window has elapsed. The upgrade neither changes the Redis keys nor deletes existing lists.

The critical IP rate limit (`CRITICAL_RATE_LIMIT` requests per `CRITICAL_RATE_LIMIT_DURATION` seconds) counts each action group separately: sign-in, registration, password reset, OAuth, account security, security verification, access tokens, payments, API key reveal, channel key reveal and token usage queries. Revealing keys or paying therefore cannot block sign-in for other browsers behind the same address.

Failed password sign-ins are also limited per account: after 10 failures within 15 minutes, further password attempts for that account return `429` with `Retry-After`, from any address and even with the right password. The counter lives in Redis (`loginFailure:user:<id>` and `loginFailure:name:<identifier>`) or, without Redis, in each node's memory. So that this limit cannot be used to keep the owner out, every completed sign-in (after any second factor, with any login method) and every completed password reset sets the HttpOnly `supermind_login_device` cookie (path `/api/user/login`, 180 days), signed with a key derived from `SESSION_SECRET` and bound to the account. Attempts from a browser holding a valid cookie for the account count only against that cookie, with the same limit, so failures from other clients do not lock it. A user locked out on a new device can reset the password by email and then sign in from the browser that completed the reset.

Open registration remains subject to the critical IP rate limit. IP limits alone do not prevent multi-account abuse spread across many IP addresses. Deployments offering public registration should also enable Turnstile and email verification. Stronger device-based or multi-signal controls require a separate security design.

## Personal access tokens

Send a panel personal access token (PAT) as `Authorization: Bearer <pat>`. A single `Authorization: <pat>` value is also supported; URL parameters are not accepted. `New-Api-User` is not used for authentication.

- A token consists of `nap_` followed by 43 random base62 characters (about 256 bits). The plaintext is returned once at creation. The database stores only a SHA-256 digest, also used as `token_ref` in audit records. A bearer value without the `nap_` prefix is never looked up as a PAT.
- Each user can have up to 20 tokens in `user_access_tokens`. Choose scopes and expiration at creation. The default lifetime is 30 days, the minimum is one hour, and a token may be set never to expire (the UI warns about the risk). Expired tokens stop working immediately and are cleaned up by the master node after the retention period.
- Scopes have the form `resource:action`. The token catalog defines personal permissions (profile, API tokens, usage, wallet and account security) and some administrative permissions. For administrative operations protected by Casbin, scopes use the same resources and actions as the administrator permission matrix. Users can grant only permissions they currently hold. Each request checks current roles and permissions, so revoking an administrative permission immediately removes the corresponding capability from tokens with that scope.
- Every panel route must declare its required scope. An undeclared route returns 403 `ACCESS_TOKEN_ROUTE_UNDECLARED`; insufficient scope returns 403 `ACCESS_TOKEN_SCOPE_DENIED`; an expired token returns 401 `ACCESS_TOKEN_EXPIRED`.
- Only browser login sessions can create, rename or revoke PATs or manage login sessions.
- A PAT can complete step-up verification. The proof is bound to that token, which must also have the scope for the operation: `channel:secret_view` for `channel.key.read`, `user:write` for `admin.user.*`, or `account_security:write` for the user's own password, 2FA, passkeys, account bindings and account deletion. PATs cannot use OAuth for step-up verification.
- Security changes made with a PAT (such as changing a password, 2FA or passkeys) sign the user out of all browser sessions. The PAT itself remains usable.
- A disabled user's tokens are unusable until the account is enabled again. Closing or deleting the account deletes its tokens, and so does recovering it: a password reset by email or by an administrator deletes all of the user's tokens (the administrator's `user.update` audit record counts them in `revoked_access_tokens`).
- Last-used time and IP address are updated at most once per token per minute. An update failure does not affect the request.

## Temporary authentication flows and step-up verification

`auth_flows` holds temporary state for OAuth, pending 2FA, passkey ceremonies and Telegram binding. The client holds only a random `flow_token`; the database stores only its HMAC digest. A flow is bound to its purpose, provider, intent, user and login session and can be consumed atomically only once. The login AuthFlow also stores the affiliate code for OAuth registration.

For standard OAuth account binding, the popup passes the callback to its opener via same-origin `postMessage`. Only the opener calls the backend binding endpoint, using its own in-memory bearer token. For Telegram binding, the signed-in frontend first creates a binding AuthFlow. The widget callback carries the `flow_token` in its path, and the server confirms that the original session is still valid. The signed Telegram widget assertion is also recorded as a one-time credential; replay is rejected.

Sensitive operations use an `X-Security-Proof` valid for one minute:

- `channel.key.read`: View a channel key.
- `passkey.register`: Register a passkey.
- `passkey.delete`: Delete a passkey.

High-risk administrative actions on other accounts also require a proof. Its scope context binds the target: a proof issued for one target or action cannot be reused for another.

| Proof scope | Context fields | When required |
| --- | --- | --- |
| `admin.user.delete` | `user_id` | `DELETE /api/user/:id` or the `delete` action of `POST /api/user/manage`. |
| `admin.user.manage` | `user_id`, `action` | `disable`, `enable`, `promote` or `demote` on `POST /api/user/manage`. The `add_quota` adjustment does not require proof. |
| `admin.user.update` | `user_id` | `PUT /api/user/` when supplying a new password or `admin_permissions`. Changes limited to the display name, group or notes do not require proof. |
| `admin.user.create` | `role` | `POST /api/user/` when creating an administrator. Creating an ordinary user does not require proof. |
| `admin.user.passkey.reset` | `user_id` | `DELETE /api/user/:id/reset_passkey`. |
| `admin.user.2fa.disable` | `user_id` | `DELETE /api/user/:id/2fa`. |
| `admin.user.binding.clear` | `user_id`, `binding_type` or `user_id`, `provider_id` | `DELETE /api/user/:id/bindings/:binding_type` or `DELETE /api/user/:id/oauth/bindings/:provider_id`, respectively. |

Only administrators and higher roles can obtain proofs for `admin.user.*`. Administrators with 2FA or a passkey enabled must use one of those methods. Otherwise, they reauthenticate with their password or a linked OAuth account. Password verification is unavailable when password login is disabled. A PAT calling these endpoints needs `user:write` and step-up verification.

A proof is bound to the user, login session, user authentication version, session version and scope. It cannot be reused across users, sessions or purposes. For a PAT, the token itself serves as the session to which the proof is bound.

For a user with 2FA enabled, both the begin and finish requests for passkey registration must carry a valid `passkey.register` proof. The finish request revalidates it before consuming the one-time AuthFlow. Registering a first passkey without 2FA does not require this header.

## Upgrade notes

- The old `session` cookie is no longer used. Existing panel sessions become invalid on upgrade; users must sign in again.
- Database migration adds `user_sessions`, `auth_flows`, `external_identity_claims` and `users.auth_version`. It initializes authentication versions for existing users and backfills unique ownership of Telegram accounts. If a Telegram ID is bound to multiple users, startup stops until the ambiguity is resolved.
- Migration adds indexes for session issuance counts and batch cleanup. Allow a maintenance window for the first startup if `user_sessions` is already large.
- `user_sessions.previous_refresh_hash` migrates from `char(64)` to `varchar(64)`. The application can read historical space-padded values. Migration must be idempotent: repeated startups must not repeatedly change the column type.
- Only the master node periodically removes expired sessions, revoked sessions past their configured retention period and AuthFlows past retention.
- Without `TRUSTED_PROXIES`, only loopback proxies are trusted. Deployments behind a proxy container, a private or public load balancer, `100.64.0.0/10`, link-local addresses or custom CNI subnets must list the proxy addresses. Use `none` to ignore all forwarded headers.
- The Redis rate limiter now uses atomic fixed windows. A burst across a boundary can reach twice the configured limit.
- During rolling upgrades, per-user limits on successful model requests may temporarily allow or reject requests incorrectly for one window as local timestamps are replaced by UTC.
- Update custom clients for the new AuthBundle, `flow_token` and security proof contracts. PAT clients can remove `New-Api-User`.
- `/api/user/token*` endpoints have been replaced by `/api/user/access_tokens`.
