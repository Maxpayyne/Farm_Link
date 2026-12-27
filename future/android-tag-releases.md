# Future: tagged Android releases with GitHub Actions

**Status:** proposed; no release workflow is implemented in the local APK milestone. `npm run android:apk` currently produces a locally signed **debug** APK for testing.

## Release trigger

Add a GitHub Actions workflow triggered by version tags such as `v1.1.0`:

```yaml
on:
  push:
    tags:
      - 'v*.*.*'
```

The workflow must verify that the tagged commit is contained in `main`; a tag alone does not prove that it was created on `main`. Reject tags that do not match the version format or whose commit is not on `main`.

## Proposed release activity

1. Merge the reviewed version and changelog changes to `main`.
2. Create and push an annotated version tag on that `main` commit.
3. GitHub Actions checks out the tag, verifies its `main` ancestry, installs Node.js 22 and a full JDK 21, and sets up the Android SDK.
4. The workflow decides explicitly whether the release is the offline local-mode APK (no `FARMLINK_SERVER_URL`) or the server-backed APK (production HTTPS origin), runs `npm ci`, the test suite, the production web build, and `npm run android:apk` (or the signed release equivalent added at that time).
5. It derives Android `versionName` from the tag and a monotonically increasing `versionCode`, then builds a **signed release APK**, not the current debug APK.
6. It uploads the APK and a SHA-256 checksum to a **draft GitHub Release**. A maintainer installs/smoke-tests the artifact against the production API, reviews the release notes, and publishes the draft.

Keep tag pushing and release publishing as separate control points so a failed or unreviewed build does not immediately become a public release.

## Signing and workflow safety

- Store the release keystore and its passwords in GitHub Actions secrets or a dedicated signing service. Never commit them or print them in logs. The root `.gitignore` excludes local `*.jks`, `*.keystore`, `*.p12`, `signing.properties` and `keystore.properties` files as defense in depth.
- Back up the signing key securely; losing it can prevent updates to the same Android application ID.
- Replace the placeholder `com.datasavanna.cropplace` in `capacitor.config.json` with one controlled by the project before the first public release, then keep it stable. Gradle reads that value for the namespace and application ID; verify the ID in the built APK rather than assuming the configuration took effect.
- The APK is either an offline local-mode bundle or a WebView wrapper for a configured CropPlace origin. Make that choice explicit in the workflow; for server-backed releases pin an HTTPS origin, confirm the site's CSP, HSTS and cookie settings work inside the WebView, and do not let the workflow accept an unreviewed server URL from a tag commit.
- Grant the workflow only the permissions it needs. Pin third-party actions to reviewed commits, protect tags and `main`, and consider a protected environment approval for access to signing secrets.
- Do not reuse the debug keystore for public releases. Play Store distribution may also require an Android App Bundle rather than an APK; decide that separately.

## Acceptance criteria

- A valid version tag on `main` produces one consistently named, signed APK and checksum attached to a draft release.
- Tests and the APK build must pass before the release artifact is created.
- Tags outside `main`, malformed versions, failed tests, a missing production server URL and failed signing do not publish a release.
- The APK version matches the tag, the signature verifies, and a maintainer can install the artifact on a test device and complete a real offer exchange against production before publication.
- Signing material never appears in source, artifacts, or workflow logs.
