# Bandwidth Tasks — Architecture Decisions & Review Reasoning Record

This document records the engineering decisions, tradeoffs, and intentionally deferred items from the December 2026 security, reliability, and architecture reviews (`facaf0a` → `7942d57` → `ba23278` → current `main`) so future reviewers (human or AI) have full context on *why* the codebase is structured the way it is.

---

## 1. Authoritative Single-Path Backend (`P1`, `R7`, `H6`)

- **Decision**: Google Calendar 2-way sync and Account & Data Deletion are **server-only** via deployed Blaze Cloud Functions (`syncGoogleCalendar`, `startGoogleCalendarOAuth`, `onTaskWrittenCalendarSync`, `pushTaskToGoogleCalendar`, `deleteUserAccount`).
- **Why**: Maintaining parallel Spark client-side fallbacks caused schema drift (`googleCalendarEventId` rule conflicts in `R7`), stored OAuth access tokens in `localStorage`, and introduced partial-delete failure modes (`H6`). Removing the client fallbacks eliminates ~235 lines of divergent code and makes `firestore.rules` + Cloud Functions the single source of truth.
- **Remaining legacy file**: `src/lib/googleCalendar.ts` retains pure mapping/formatting helpers and `clearStoredCalendarToken()` (called on sign-out/disconnect to purge any tokens left over from older versions) plus unit tests in `src/lib/googleCalendar.test.ts`.

---

## 2. Persistence, Diffing & Error Visibility (`P3`, `P4`, `P5`, `H5`)

- **Decision**:
  - Extract Firestore writes into `src/data/firestoreRepo.ts` (`writeFirestoreDoc`, `patchFirestoreDoc`, `deleteFirestoreDoc`) returning `Promise<boolean>` and routing all failures to Sentry via `captureAppError`.
  - Attach error callbacks to all 13 `onSnapshot` listeners in `src/data/useFirestoreSubscriptions.ts` so listeners never fail silently.
  - Enhance `buildChangedFieldsPatch` (`src/data/storeHelpers.ts`) with `deletedValue: deleteField()` so any optional field cleared to `undefined` is automatically deleted in Firestore without per-field special cases (`P5`).
  - Diff editor saves (`TaskEditorDialog`, `NoteEditorDialog`) against the snapshot captured when the dialog opened (`initialTaskSnapshotRef` / `initialNoteSnapshotRef`) so concurrent partner edits to untouched fields are never overwritten (`H5`).
  - Split `AppStoreContext` into `AppStateContext` + `AppActionsContext` (`useAppState`, `useAppActions`, with backwards-compatible `useAppStore`) as Step 1 of breaking up `store.tsx` (`P3`).
- **Why incremental rather than a full store rewrite**: Keeping `useAppStore()` backwards-compatible allows migrating heavy consumers to `useAppActions()` / domain hooks safely without destabilizing 24+ components in a single commit.

---

## 3. Security & Calendar Invariants (`C1`, `C2`, `H2`, `H4`, `R1`, `R2`, `R8`)

- **OAuth Callback & Session Binding (`C1`, `H4`)**:
  - `renderOAuthResultHtml` escapes all interpolated strings, uses a per-request CSP nonce (`default-src 'none'; script-src 'nonce-...'`), and restricts `postMessage` to the exact app origin.
  - `oauthStates/{nonce}` is consumed and deleted atomically in a Firestore transaction.
  - **Known intentional tradeoff (`H4` on Android)**: Web OAuth enforces a `SameSite=Lax; Secure` `bw_gcal_oauth` cookie bound via SHA-256 `bindHash`. Native Android hands OAuth off to the system Chrome browser (`openExternalUrl`), which does not share cookies with the Capacitor WebView (`https://localhost`), so `bindHash` remains optional for Android while still enforcing HMAC signature + 10-minute TTL + single-use nonce consumption.
- **Google Calendar Deterministic IDs (`R1`)**:
  - `buildDeterministicGoogleEventId(taskId)` produces `b` + 32 lowercase hex chars (`[0-9a-f]`), which is strictly within Google Calendar's base32hex `[a-v0-9]` alphabet.
  - `createOrReviveGoogleEvent` is shared across `onTaskWrittenCalendarSync`, `syncUserGoogleCalendar`, and `pushTaskToGoogleCalendar`, and revives previously deleted IDs on HTTP `409` via `PATCH { ...body, status: 'confirmed' }`.
- **Workspace Membership & Departed Assignees (`C2`, `R2`, `R8`)**:
  - All workspace joins go exclusively through the rate-limited `joinWorkspaceByCode` callable.
  - When a solo user leaves their old workspace, `joinWorkspaceByCode` retires the old household in place (`memberUids: []`, `inviteCode: ''`) and deletes its `/invites/{code}` doc rather than deleting the household document, preventing anyone from re-creating that household ID to read leftover shared data (`R8`).
  - `firestore.rules` validates `isUidInHousehold(householdId, assigneeId)` on task `update` **only when `assigneeId` changes**, so tasks previously assigned to a departed member remain editable and reassignable (`R2`).

---

## 4. Build, Lint & Release Discipline (`P6`, `P10`, `H3`, `R3`, `R4`)

- **ESLint Gate (`P6`)**: Added `eslint.config.js` (`@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`) with `npm run lint` (`--max-warnings 0`) enforced in `.github/workflows/build-android-apk.yml`.
- **Reproducible Builds (`P10`)**: Pinned Node `22` in `.nvmrc`, pinned `firebase-tools@14` in CI, and added `"predeploy": ["npm run build"]` under `hosting` in `firebase.json` so stale `dist/` output cannot be deployed.
- **Android Release Signing Cutover (`H3`, `R3`, `R4`)**:
  - `android/app/build.gradle`, `android/app/proguard-rules.pro` (including `-dontwarn` rules for `@capacitor-firebase/authentication`'s optional `compileOnly` providers), and `.github/workflows/build-android-apk.yml` are ready for signed R8 release builds.
  - **Intentionally opt-in until cutover**: CI continues building with the existing deterministic debug keystore until `ANDROID_RELEASE_KEYSTORE_B64` (plus password/alias secrets) is configured in GitHub Secrets and the release keystore's SHA-1/SHA-256 fingerprints are registered in Firebase Console. When cutting over, existing installs will require a one-time uninstall/reinstall (all user data lives in Firestore).

---

## 5. Intentionally Deferred Items (and Why)

- **`H1` (Per-user Apps Script bridge tokens)**: The Apps Script bridge is a personal/single-household legacy integration superseded by Blaze server-side Google Calendar sync. Per-user token issuance is deferred unless multi-household external users adopt the Apps Script bridge.
- **`P2` (Full Zod schema across web + functions + rules)**: High effort (`M–L`) relative to current risk now that the app is single-writer per feature. Incremental runtime guards in `normalize.ts` are preferred over a full schema rewrite for now.
- **`P7` (Full component & Cloud Function handler test harness)** and **`P9` (Versioned JS-to-Java bridge payload)**: Low immediate risk given small read-only widgets and 109 passing unit/functions tests + Playwright E2E + CI Firestore rules emulator tests; revisit as the team or feature surface expands.
