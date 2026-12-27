# Future: Android connectivity, offline behaviour and shared data

**Status:** partially implemented. The bundled debug APK now uses an on-device local API; sync, native notifications and release separation are still proposed.

## Current boundary

The website and the Capacitor Android app build from the same React source. CropPlace has an HTTPS-ready Express API and a SQLite database (`api.js`, `server.js`): accounts, listings, offers, ratings, reports and moderation live on the server, and the browser keeps only a session cookie and small UI preferences in `sessionStorage`.

The Android project in `android/` wraps the production web build. With no `FARMLINK_SERVER_URL`, it loads the bundled `dist/` and `src/localApi.js` provides an equivalent device-local API backed by `localStorage` under `farmlink.local.v1`: the bundled sample market is seeded, and accounts, listings, offers, counters, ratings and reports stay on that installation. There is no server validation, moderation queue, rate limiting, sync, background refresh, push notification or backup export for that local data yet. Setting `FARMLINK_SERVER_URL` instead makes the WebView load a deployed CropPlace site and use its same-origin Express/SQLite API. The APK does not yet have a reviewed release-signing or tag-release pipeline.

## Target architecture

```text
Web browser ──┐
              ├─→ HTTPS CropPlace site (Express + SQLite API)
Android app ──┘        (loaded in the Capacitor WebView via server.url)
```

Offline mode deliberately avoids inventing a cross-origin API transport: it stores a single-device marketplace locally and exposes the same `api(path, body)` shape to the React UI. A future shared/sync mode should move to a deployed HTTPS site (preserving same-origin cookies, CSP, server-side validation and rate limits) or design an explicit authenticated sync protocol with conflict handling and idempotency keys.

## Decisions to make before implementation

- **Connectivity model:** keep the current local-only offline mode as a demo, or add export/import for local data and an outbox to a deployed server. Any sync needs idempotency keys, conflict handling and a clear indication of what has not reached the server yet.
- **Server configuration:** keep `FARMLINK_SERVER_URL` as a build/sync-time setting, or let users enter/switch a server in the app. Avoid committing a deployment URL that cannot be changed later.
- **Accounts on Android:** local-mode passwords are hashed and stored in the WebView's `localStorage`; for server mode the session cookie is `HttpOnly` and `SameSite=Lax`. Verify sign-in, sign-out and sliding session renewal inside the Capacitor WebView on real devices before release.
- **Notifications:** decide whether unread offer updates use polling only or native push, and which server credentials and user consent that needs.
- **Operations:** choose production hosting with persistent storage, backups, monitoring, retention and a recovery plan before pointing APKs at real user data. Android app updates must keep the same application ID and signing key.

## Suggested delivery slices

1. Verify the offline debug APK on a phone: registration, posting, offers, counters, ratings, reports and data survival across app restarts.
2. Add export/import or a backup path for local mode, and automated checks that the APK uses local mode when `FARMLINK_SERVER_URL` is unset and server mode when it is set.
3. Decide whether local mode ships as a demo only or needs sync to a deployed server, then test against staging.
4. Add the signed tag-release workflow described in [android-tag-releases.md](android-tag-releases.md).

## Acceptance criteria

- With `FARMLINK_SERVER_URL` set, an installed APK reaches the configured CropPlace server and reads and writes the same listings, offers and account as the website.
- With no server URL, the APK opens the bundled local marketplace and keeps local records across restarts without claiming they are synced or backed up.
- No database credentials, signing keys or operator tokens are present in the APK or its web assets.
- Local data can be exported/restored or is clearly described as device-only and disposable.
- Account sessions survive ordinary WebView restarts as intended and are cleared on sign-out.
