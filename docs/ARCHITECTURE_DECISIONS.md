# Bandwidth Tasks — Architecture Decisions & Review Reasoning Record

This document records the engineering decisions, tradeoffs, and intentionally deferred items from the December 2026 security, reliability, and architecture reviews (`facaf0a` → `7942d57` → `ba23278` → current `main`) so future reviewers (human or AI) have an accurate record of what is implemented and what remains open.

---

## 1. Server-Only Calendar Sync & Account Deletion (`P1`, `R7`, `H6`)

- **Decision**: Google Calendar 2-way sync and Account & Data Deletion are invoked **server-only** via deployed Blaze Cloud Functions (`syncGoogleCalendar`, `startGoogleCalendarOAuth`, `onTaskWrittenCalendarSync`, `pushTaskToGoogleCalendar`, `deleteUserAccount`).
- **Why**: Parallel client-side fallbacks in `store.tsx` drifted from `firestore.rules` (`googleCalendarEventId` rule conflicts in `R7`), stored OAuth access tokens in `localStorage`, and introduced partial-delete failure modes (`H6`).
- **Actual state of `src/lib/googleCalendar.ts`**: `store.tsx` no longer calls the legacy client-side OAuth/sync functions, but `src/lib/googleCalendar.ts` still retains its pure mapping helpers (plus legacy client sync functions still covered by `googleCalendar.test.ts`) and `clearStoredCalendarToken()` (called on sign-out/disconnect to purge tokens left over from older builds).

---

## 2. Persistence, Diffing & Store Decomposition (`P3`, `P4`, `P5`, `H5`)

- **What is implemented**:
  - `src/data/store.tsx` (~580 lines, down from ~2,217 lines) is now a lean coordinator delegating domain actions to four focused hook modules: `useAuthWorkspaceActions.ts`, `useTaskActions.ts`, `useNoteListTagActions.ts`, and `useCalendarProfileActions.ts`.
  - `AppStoreContext` is split into strongly typed `AppStateContext` (`useAppState`) + `AppActionsContext` (`useAppActions`), alongside backwards-compatible `useAppStore` so components can adopt `useAppActions()` incrementally without a flag-day rewrite.
  - `src/data/firestoreRepo.ts` (`writeFirestoreDoc`, `patchFirestoreDoc`, `deleteFirestoreDoc`) returns `Promise<boolean>` and routes all failures to Sentry via `captureAppError`.
  - All 13 `onSnapshot` listeners in `src/data/useFirestoreSubscriptions.ts` attach error callbacks reporting to `captureAppError`.
  - `buildChangedFieldsPatch` (`src/data/storeHelpers.ts`) accepts `deletedValue: deleteField()` so any optional field cleared to `undefined` is deleted in Firestore automatically (`P5`).
  - `TaskEditorDialog` and `NoteEditorDialog` diff saves against the snapshot captured when the dialog opened (`initialTaskSnapshotRef` / `initialNoteSnapshotRef`) so untouched fields don't clobber concurrent partner edits (`H5`).
- **Deliberate UX & migration nuances**:
  - **Optimistic UI vs. awaiting writes (`P4`)**: Routine interactive actions (checkbox toggles, edits, quick-add) intentionally update local state optimistically without blocking on a network round-trip so the PWA remains responsive offline and on mobile. Failures are no longer silent (`firestoreRepo.ts` reports them to Sentry and surfaces an error toast). Bulk/destructive operations (`importTickTickBackup`, `deleteMyAccount`, `joinHouseholdByCode`) *do* await server settlement.
  - **Incremental `useAppActions()` adoption (`P3`)**: Existing components still read `useAppStore()` for backwards compatibility; migrating action-only consumers to `useAppActions()` can now happen file-by-file.
  - **Local vs. CI Rules Testing**: Local runs on this Windows machine lack a JDK, so `npm run test:rules` is executed on every push via GitHub Actions CI (`.github/workflows/build-android-apk.yml` with Temurin Java 21 + Firestore Emulator).

---

## 3. Security & Calendar Invariants (`C1`, `C2`, `H2`, `H4`, `R1`, `R2`, `R8`, `N4`, `N5`)

- **OAuth Callback & Session Binding (`C1`, `H4`)**:
  - `renderOAuthResultHtml` escapes all interpolated strings, enforces a per-request CSP nonce (`default-src 'none'; script-src 'nonce-...'`), and restricts `postMessage` to the exact app origin.
  - `oauthStates/{nonce}` is consumed and deleted atomically in a Firestore transaction.
  - **Session/Account binding on both Web and Android (`H4`)**:
    - On Web, `connectGoogleCalendar` sets a `SameSite=Lax; Secure` `bw_gcal_oauth` cookie and passes its SHA-256 `bindHash`; the callback verifies the cookie matches `bindHash`.
    - Whenever `bindHash` is absent (native Android external browser OR any attempt to omit cookie binding), the callback fetches `https://www.googleapis.com/oauth2/v2/userinfo` (using `userinfo.email` scope) and **requires** that the authorizing Google account's verified email matches the signed-in Firebase Auth user's email (`admin.auth().getUser(uid).email`), revoking the token and returning HTTP 403 on mismatch.
- **Google Calendar Deterministic IDs (`R1`)**:
  - `buildDeterministicGoogleEventId(taskId)` produces `b` + 32 lowercase hex chars (`[0-9a-f]`, strictly within Google's base32hex `[a-v0-9]` alphabet).
  - `createOrReviveGoogleEvent` is shared across `onTaskWrittenCalendarSync`, `syncUserGoogleCalendar`, and `pushTaskToGoogleCalendar`, and revives deleted IDs on HTTP `409` via `PATCH { ...body, status: 'confirmed' }`.
- **Workspace Membership, Retired Households & Account Deletion (`C2`, `R2`, `R8`, `N4`, `N5`)**:
  - All workspace joins go exclusively through the rate-limited `joinWorkspaceByCode` callable. `users/{uid}.householdId` is immutable from the client SDK on `update` (`firestore.rules`).
  - When a solo user leaves their old workspace, `joinWorkspaceByCode` retires the old household in place (`memberUids: []`, `inviteCode: ''`) and deletes its `/invites/{code}` doc rather than deleting the household doc (`R8`).
  - `joinWorkspaceByCode` rejects any household with `memberUids.length === 0` or `hhData.inviteCode !== code`, so retired households and stale invite codes cannot be rejoined (`N5`).
  - `deleteUserAccount` verifies `memberUids.includes(uid)` before touching any household or its collections, preventing a user from wiping a retired or non-member household (`N4`).
  - `firestore.rules` validates `isUidInHousehold(householdId, assigneeId)` on task `update` **only when `assigneeId` changes** (`R2`), and requires `request.auth.uid == request.resource.data.assigneeId` when transitioning `assignmentStatus` to `'accepted'` (`H2`).

---

## 4. Build, Lint & Release Discipline (`P6`, `P10`, `H3`, `R3`, `R4`)

- **ESLint Gate (`P6`)**: `eslint.config.js` (`@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`) runs `npm run lint` (`--max-warnings 0`) in CI. Note: type-aware `no-floating-promises` is not enabled yet.
- **Reproducible Builds (`P10`)**: `.nvmrc` pins Node `22`, CI pins `firebase-tools@14`, and `firebase.json` runs `"predeploy": ["npm run build"]` under `hosting`.
- **Android Release Signing Cutover (`H3`, `R3`, `R4`)**:
  - `android/app/build.gradle`, `android/app/proguard-rules.pro` (including `-dontwarn` rules for `@capacitor-firebase/authentication`'s optional `compileOnly` providers), and `.github/workflows/build-android-apk.yml` are ready for signed R8 release builds once `ANDROID_RELEASE_KEYSTORE_B64` (plus password/alias secrets) and updated Firebase SHA-1/SHA-256 fingerprints are configured.
  - **Cutover caveat (`R4`)**: Switching from the debug keystore to a new release keystore changes the APK signing certificate, so existing installs will require a one-time uninstall/reinstall. Synced tasks, notes, lists, and profile settings are stored in Firestore and will restore on sign-in, **but** any unsynced offline Firestore writes and local device preferences (widget transparency, Quick-Add toggle) will be lost on uninstall.

---

## 5. Intentionally Deferred / Open Items

- **`H1` (Per-user Apps Script bridge tokens)**: `integrations/apps-script/SETUP.md` still uses a shared `BRIDGE_SECRET` for Gmail import (which has no Cloud Function replacement yet) and legacy Apps Script calendar sync. Per-user tokens (or `ScriptApp.getIdentityToken()`) remain open and should be implemented before onboarding untrusted/multi-household bridge users.
- **`N2` (Recurring task ownership on cross-member completion)**: Currently, completing another member's recurring task sets `ownerId: currentUserUid` and `assignmentStatus: 'pending'` on the next occurrence to satisfy `firestore.rules` create invariants. Product decision needed on whether a server-side trigger should spawn recurring occurrences instead so original `ownerId` and `'accepted'` status can be preserved.
- **`P2` (Shared runtime schema validation)**: Tasks are written from multiple places (client store, `bridgeApi`, `calendarSync.ts`, `dispatchScheduledReminders`, `deleteUserAccount`). Full Zod validation across web + functions + rules is deferred due to effort (`M–L`); incremental runtime guards in `normalize.ts` are the current mitigation.
- **`P7` / `P9` (Component/handler tests & versioned JS-to-Java bridge)**: Deferred for now; local Java installation is also needed to run `npm run test:rules` locally (currently executed in GitHub Actions CI).
