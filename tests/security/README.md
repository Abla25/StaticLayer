# tests/security — integration tests (Miniflare + local D1 in workerd)

- `replay-concurrency.test.ts` — **mandatory** anti-replay concurrency invariant:
  N=10 concurrent posts sharing one `challenge_id` ⇒ exactly 1×200 + 9×409, and
  the store holds exactly 1 comment + 1 consumed challenge. Also covers
  sequential replay, expired challenges, invalid PoW, tampered signatures,
  oversized bodies, and the admin-login cookie attributes.
- `worker.ts` — spawns the REAL runtime Worker (bundled with esbuild) in
  Miniflare with a fresh ephemeral D1, applying the real migration.
- `xss.test.ts` — comment/reaction/poll rendering uses textContent only (new
  payloads are covered by the widget suites and the hardening tests).
- `csrf.test.ts` — CSRF double-submit on admin mutations.
- `no-ip-persistence.test.ts` — no IP columns/headers; the widget's only browser
  storage is the two documented anonymous voter tokens.
- `widget-i18n.test.ts` — locale selection/auto-detect and dictionary parity.
- Additional security tests cover CORS, admin auth, PoW replay, polls,
  reactions, comments, GitHub/Access login, Telegram, retention, schema
  bootstrap, and the hardening fixes from the 2026-12 security audit.
