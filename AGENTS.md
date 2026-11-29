# Bandwidth Project Agent Rules & Setup Notes

## Product & UX Rules
- **Personal-only Bandwidth**: Daily Bandwidth is strictly private to each user — never display another member's Bandwidth. Keep the metric name abstracted via `src/config/terminology.ts` so users can rename it in Settings.
- **1–5 User Workspaces**: Support solo, couple, household, or small teams up to 5 Google accounts with opt-in `shareTasksWithGroup`, strict owner-only private lists/tasks/notes, and incoming task assignments with Accept / Decline (plus optional note to sender).
- **Bandwidth Bar**: Visually distinguish **Completed** (solid green) vs **Added / Open** (striped primary, shifting amber/red near/over cap) vs **Calendar events**.
- **Keep `README.md` accurate**: Update `README.md` whenever major user-facing features or platform support change.

## Windows Toolchain (This Machine)
- PowerShell ExecutionPolicy blocks `.ps1` shims — always invoke `npm.cmd`, `npx.cmd`, and `firebase.cmd`.
- PowerShell 5.1 does not support `&&` — chain commands with `; if ($LASTEXITCODE -eq 0) { ... }`.
- Portable Git (`MinGit`): `$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd\git.exe`.
- GitHub CLI: `C:\Program Files\GitHub CLI\gh.exe` (logged in as `eehren6`).

## Firebase & Firestore Conventions
- Project ID: `bandwidth-tasks-app` (live PWA at `https://bandwidth-tasks-app.web.app`).
- Always strip `undefined` properties before `setDoc` / `updateDoc` (Firestore rejects `undefined`).
- Keep Firestore `onSnapshot` queries statically provable by `firestore.rules` (split shared, owner, and assignee queries and merge by ID).
- Never initialize live Firebase mode with demo seed accounts on refresh; wait cleanly for `onAuthStateChanged` with a fallback timeout and `try/catch` around profile load.
- **Spark-plan Storage timeout**: Always wrap Firebase Storage uploads (`uploadString` / `uploadBytes`) in a short timeout (~3.5s) before falling back to compressed inline data URLs — Firebase SDK retries unprovisioned Spark buckets for minutes and hangs UI upload states.

## Android App & GitHub Actions CI
- Capacitor Android project is committed at `android/` (`app.bandwidth.tasks`, Gradle 8.14.3, AGP 8.13.0, compileSdk 36, requires Java 21).
- Native Android features are implemented in Java under `android/app/src/main/java/app/bandwidth/tasks/` (`BandwidthWidgetProvider`, `QuickAddNotificationHelper`, `BandwidthBridgePlugin`, `MainActivity`) and bridged via `src/lib/androidBridge.ts`.
- Keep `.github/workflows/build-android-apk.yml` on Node 24-native action majors (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/setup-java@v6`, `actions/upload-artifact@v7`) to avoid deprecation warnings.
- Because the GitHub mobile app does not display Actions **Artifacts**, publish downloadable APKs via **GitHub Pre-releases** (`gh release create ... --prerelease`) for 1-tap phone installs.
- **Native Android Google Sign-In required**: Never rely on Firebase Web `signInWithPopup` / `signInWithRedirect` inside Capacitor Android WebView (`https://localhost` loses `sessionStorage` on browser handoff). Always use `@capacitor-firebase/authentication` + `signInWithCredential` on Android (`isNativeAndroid()`), backed by `google-services.json` and a deterministic signing keystore restored from GitHub Secrets (`ANDROID_GOOGLE_SERVICES_JSON_B64`, `ANDROID_DEBUG_KEYSTORE_B64`) whose SHA-1/SHA-256 are registered on Firebase Android app `1:769721903842:android:a48af34f1c6ab4fed94cbb`.
- **Explicit native-vs-browser test scope**: Browser UI tests in Preview Mode validate layout, responsiveness, and client logic only — before cutting an APK release, explicitly verify native-only paths (native Google Sign-In config, `google-services.json`, deterministic signing key, and `BandwidthBridge` plugin registration).
