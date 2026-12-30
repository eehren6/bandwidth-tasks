# Bandwidth Tasks — Architecture Decisions & Review Reasoning Record

This document records the engineering decisions, tradeoffs, and intentionally deferred items from the December 2026 security, reliability, and architecture reviews (`facaf0a` → `7942d57` → `ba23278` → current `main`) so future reviewers (human or AI) have an accurate record of what is implemented and what remains open.

---

## 1. Server-Only Calendar Sync & Account Deletion (`P1`, `R7`, `H6`)

- **Decision**: Google Calendar 2-way sync and Account & Data Deletion are invoked **server-only** via deployed Blaze Cloud Functions (`syncGoogleCalendar`, `startGoogleCalendarOAuth`, `onTaskWrittenCalendarSync`, `pushTaskToGoogleCalendar`, `deleteUserAccount`).
- **Why**: Parallel client-side fallbacks in `store.tsx` drifted from `firestore.rules` (`googleCalendarEventId` rule conflicts in `R7`), stored OAuth access tokens in `localStorage`, and introduced partial-delete failure modes (`H6`).
- **Actual state of `src/lib/googleCalendar.ts`**: Dead client-side OAuth and client REST sync functions (`requestGoogleCalendarAccessToken`, `saveStoredCalendarToken`, `getStoredCalendarToken`, `runTwoWayGoogleCalendarSync`) have been removed. `src/lib/googleCalendar.ts` retains only `clearStoredCalendarToken()` (purging any legacy token left from older builds), pure mapping helpers, and Cloud Function callable wrappers. Server-side `OAUTH_SCOPES` (`calendar.readonly`, `calendar.events`, `userinfo.email`) were audited and retained because reading `/users/me/calendarList` and read-only/subscribed calendars requires `calendar.readonly`.

---

## 2. Persistence, Diffing & Store Decomposition (`P3`, `P4`, `P5`, `H5`)

- **What is implemented**:
  - `src/data/store.tsx` (~660 lines, down from ~2,217 lines) is now a lean coordinator delegating domain actions to four focused hook modules: `useAuthWorkspaceActions.ts`, `useTaskActions.ts`, `useNoteListTagActions.ts`, and `useCalendarProfileActions.ts`.
  - `AppStoreContext` is split into strongly typed `AppStateContext` (`useAppState`) + `AppActionsContext` (`useAppActions`), alongside backwards-compatible `useAppStore` so components can adopt `useAppActions()` incrementally without a flag-day rewrite.
  - `src/data/firestoreRepo.ts` (`writeFirestoreDoc`, `patchFirestoreDoc`, `deleteFirestoreDoc`) returns `Promise<boolean>` and routes all failures to Sentry via `captureAppError`.
  - All 15 `onSnapshot` listeners in `src/data/useFirestoreSubscriptions.ts` attach error callbacks reporting to `captureAppError`.
  - `buildChangedFieldsPatch` (`src/data/storeHelpers.ts`) accepts `deletedValue: deleteField()` so any optional field cleared to `undefined` is deleted in Firestore automatically (`P5`).
  - `TaskEditorDialog` and `NoteEditorDialog` diff saves against the snapshot captured when the dialog opened (`initialTaskSnapshotRef` / `initialNoteSnapshotRef`) so untouched fields don't clobber concurrent partner edits (`H5`).
- **Deliberate UX & migration nuances**:
  - **Optimistic UI vs. awaiting writes (`P4`)**: Routine interactive actions (checkbox toggles, edits, quick-add) intentionally update local state optimistically without blocking on a network round-trip so the PWA remains responsive offline and on mobile. Failures are no longer silent (`firestoreRepo.ts` reports them to Sentry and surfaces an error toast). Bulk/destructive operations (`importTickTickBackup`, `deleteMyAccount`, `joinHouseholdByCode`) *do* await server settlement.
  - **Incremental `useAppActions()` adoption (`P3`)**: `QuickAddBar` and `LoginScreen` now consume `useAppState()` / `useAppActions()` directly; remaining components still read `useAppStore()` for backwards compatibility and can be migrated file-by-file.
  - **Local vs. CI Rules Testing**: Local runs on this Windows machine lack a JDK, so `npm run test:rules` is executed on every push via GitHub Actions CI (`.github/workflows/build-android-apk.yml` with Temurin Java 21 + Firestore Emulator).

---

## 3. Security & Calendar Invariants (`C1`, `C2`, `H2`, `H4`, `R1`, `R2`, `R8`, `N4`, `N5`)

- **OAuth Callback & Session Binding (`C1`, `H4`)**:
  - `renderOAuthResultHtml` escapes all interpolated strings, enforces a per-request CSP nonce (`default-src 'none'; script-src 'nonce-...'`), and restricts `postMessage` to the exact app origin.
  - `oauthStates/{nonce}` is consumed and deleted atomically in a Firestore transaction.
  - **Session/Account binding on both Web and Android (`H4`)**:
    - On Web, `connectGoogleCalendar` sets a `SameSite=Lax; Secure` `bw_gcal_oauth` cookie and passes its SHA-256 `bindHash`; the callback verifies the cookie matches `bindHash`.
    - Whenever `bindHash` is absent (native Android external browser OR any attempt to omit cookie binding), the callback fetches `https://www.googleapis.com/oauth2/v2/userinfo` (using `userinfo.email` scope) and **requires** that `authUser.emailVerified === true`, `userInfo.verified_email === true`, and the authorizing Google account's email matches the signed-in Firebase Auth user's email (`H4`, `N16`), revoking the token and returning HTTP 403 on mismatch. **Tradeoff**: on Android, users can only connect the Google Calendar belonging to the same Google account they signed into Bandwidth with (secondary work calendars on a different Google account must be connected on Web or shared into the primary Google account).
- **Google Calendar Deterministic IDs (`R1`)**:
  - `buildDeterministicGoogleEventId(taskId)` produces `b` + 32 lowercase hex chars (`[0-9a-f]`, strictly within Google's base32hex `[a-v0-9]` alphabet).
  - `createOrReviveGoogleEvent` is shared across `onTaskWrittenCalendarSync`, `syncUserGoogleCalendar`, and `pushTaskToGoogleCalendar`, and revives deleted IDs on HTTP `409` via `PATCH { ...body, status: 'confirmed' }`.
- **Workspace Membership, Retired Households & Account Deletion (`C2`, `R2`, `R8`, `N3`, `N4`, `N5`, `N12`, `N13`, `N14`)**:
  - All workspace joins go exclusively through the rate-limited `joinWorkspaceByCode` callable. `users/{uid}` disallows client `delete` (`allow delete: if false;`), requires `householdId == null || isWorkspaceMember(householdId)` on `create`, and keeps `householdId` immutable on `update` (`N14`).
  - `bridgeApi`, `syncUserGoogleCalendar`, `pushTaskToGoogleCalendar`, and `deleteUserAccount` all verify `households/{householdId}.memberUids.includes(uid)` before trusting `user.householdId` (`N4`, `N14`).
  - `tasks` rules require `isWorkspaceMember(resource.data.householdId)` on `read`, `update`, and `delete` even for `ownerId`/`assigneeId`, and `useFirestoreSubscriptions.ts` scopes both `ownedTasks` and `assignedTasks` listeners with `where('householdId', '==', hhId)` (`N3`).
  - When a solo user leaves their old workspace, `joinWorkspaceByCode` retires the old household in place (`memberUids: []`, `inviteCode: ''`) and deletes its `/invites/{code}` doc rather than deleting the household doc (`R8`).
  - `joinWorkspaceByCode` rejects retired households (`memberUids.length === 0`), mismatched codes, and legacy short codes (`< 10` random chars); members can rotate to a fresh 10-character code at any time via `rotateWorkspaceInviteCode` (`N5`).
  - `firestore.rules` validates `isUidInHousehold(householdId, assigneeId)` on task `update` **only when `assigneeId` changes** (`R2`), and enforces `isValidAssignmentStatusTransition` on `assignmentStatus` changes (unchanged allowed for legacy/bridge tasks and owner completion `N12`; `'accepted'` requires `uid == next.assigneeId`; `'declined'` requires `uid == existing.assigneeId`; `'pending'` requires `assigneeId` change; deleting `assignmentStatus` to `null` is denied) (`H2`, `N13`).
- **Server-Side Recurring Task Spawning (`N2` Option A)**:
  - In live Firebase mode, `onTaskWrittenRecurringSpawn` (`functions/src/recurringTasks.ts`) handles both `todo → done` next-occurrence spawning (atomically via `db.runTransaction` with deterministic IDs, preserving original `ownerId` and `'accepted'` status) and `done → todo` cleanup of untouched spawned docs. Preview/Demo mode retains local spawning.
  - **Tradeoff**: completing a recurring task while offline will not materialize the next occurrence until the device reconnects and syncs with Firestore.
- **Web Push SW Scope Migration & Android 13+ Briefing Permission (`N9`, `N15`)**:
  - Existing web push users (`notificationsEnabled && Notification.permission === 'granted'`) run a one-time silent migration (`bw_fcm_scope_v2_<uid>`) on app load that unsubscribes any legacy `/` push subscription, removes the old token via `arrayRemove`, and registers a fresh token under `/firebase-cloud-messaging-push-scope` (`N9`).
  - `App.tsx` is the sole writer of `syncAndroidMorningBriefing` (real headline/body) and prompts for `POST_NOTIFICATIONS` at most once per user via `bw_briefing_perm_asked_<uid>`, resetting only when explicitly switched from `'off'` to enabled in Settings (`N15`).
- **Real-Time Open-Editor Sync, 3-Way Conflict Merging & Throttled Shared Push (`docs/REALTIME_SYNC.md`)**:
  - Open `NoteEditorDialog` and `TaskEditorDialog` instances subscribe to live store snapshots and run pure 3-way merges (`src/lib/realtimeMerge.ts`) keyed by item `id` for checklists/subtasks; disjoint edits auto-merge silently, while same-field dirty edits surface a non-blocking banner and require explicit confirmation (`Load Theirs` / `Keep Both` / `Keep Mine`) before overwriting on Save.
  - Shared-item notifications require `!isPrivate`, `>= 2` verified workspace participants, and `updatedByUid !== recipientUid`, suppressing foreground alerts when `activeEditorRegistry` reports the item is already open and throttling background FCM pushes (`onNoteWrittenSharedUpdate` / `onTaskWrittenSharedUpdate`) via transactional cooldowns in server-only `sharedUpdateNotifCooldowns/{docId}` (`allow read, write: if false;`).

---

## 4. Build, Lint & Release Discipline (`P6`, `P10`, `H3`, `R3`, `R4`)

- **ESLint Gate (`P6`)**: `eslint.config.js` (`@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`) runs `npm run lint` (`--max-warnings 0`) in CI. Note: type-aware `no-floating-promises` is not enabled yet.
- **Reproducible Builds (`P10`)**: `.nvmrc` pins Node `22`, CI pins `firebase-tools@14`, and `firebase.json` runs `"predeploy": ["npm run build"]` under `hosting`.
- **Android Release Signing Cutover (`H3`, `R3`, `R4`)**:
  - `android/app/build.gradle`, `android/app/proguard-rules.pro` (including `-dontwarn` rules for `@capacitor-firebase/authentication`'s optional `compileOnly` providers), and `.github/workflows/build-android-apk.yml` are ready for signed R8 release builds once `ANDROID_RELEASE_KEYSTORE_B64` (plus password/alias secrets) and updated Firebase SHA-1/SHA-256 fingerprints are configured.
  - `android/variables.gradle` now sets `rgcfaIncludeGoogle = true` (`N10`) so `@capacitor-firebase/authentication` bundles `play-services-auth`, `androidx.credentials`, and `googleid` as runtime `implementation` dependencies in R8 release builds. **Verification prerequisite**: native Google Sign-In must still be tested on a real Android device with an R8 release APK before switching production release signing.
  - **Cutover caveat (`R4`)**: Switching from the debug keystore to a new release keystore changes the APK signing certificate, so existing installs will require a one-time uninstall/reinstall. Synced tasks, notes, lists, and profile settings are stored in Firestore and will restore on sign-in, **but** any unsynced offline Firestore writes and local device preferences (widget transparency, Quick-Add toggle) will be lost on uninstall.

---

## 5. Round 5 Pre-Store-Submission Decisions & Implemented Invariants (`docs/ROUND5_PRE_STORE_PLAN.md`)

- **Implemented — Play Store vs. Sideload Gradle Product Flavors (`S1`, `S2`)**: `android/app/build.gradle` defines `flavorDimensions "distribution"` with `play` (`BuildConfig.SELF_UPDATE = false`) and `sideload` (`BuildConfig.SELF_UPDATE = true`). `REQUEST_INSTALL_PACKAGES`, the `apk_updates` FileProvider cache path, and `SelfUpdater.java` live exclusively under `android/app/src/sideload/`, while `android/app/src/play/` compiles a no-op stub with zero installer permissions or code. `BandwidthBridgePlugin.getNativeSettings()` exposes `selfUpdateSupported` so `updater.ts` and `SettingsView.tsx` hide self-update checks on Play builds. CI builds `sideload` APKs for `android-latest` and runs `lintPlayRelease bundlePlayRelease` (with a manifest check rejecting `REQUEST_INSTALL_PACKAGES`) in `build-play-aab`. `VoiceCaptureActivity` is set to `android:exported="false"` (keeping the `BandwidthVoiceLauncher` alias exported/disabled by default), and `android/.gitignore` ignores `*.jks` / `*.keystore`.
- **Implemented — Public Compliance & Account Deletion Storage/Household Hardening (`S4`, `S5`, `S6`)**: Added `public/delete-account.html`, rewrote `public/privacy.html` for Play Data Safety & Google OAuth Limited Use verification, and linked `/delete-account.html` from `public/terms.html` and `LoginScreen.tsx`. `deleteUserAccount` (`functions/src/index.ts`, `functions/src/accountDeletion.ts`) now deletes the entire `workspaces/${householdId}/` Storage prefix for solo workspaces, reference-counts deleted private attachments against remaining household tasks/notes in shared workspaces, and retires emptied solo households in place (`memberUids: []`, `memberEmails: []`, `inviteCode: ''`) rather than deleting `households/${householdId}`.
- **Implemented — Briefing Email Locked to Verified Auth Email (`H1`, Decision `2A`)**: Morning Briefing emails (`dispatchMorningBriefings`) and test sends (`sendTestMorningBriefingEmail`) ignore any client-supplied `emailTo` and deliver exclusively to the user's verified Firebase Auth email (`emailVerified === true`). Delivery timestamps (`lastEmailSentDate` / `lastPushSentDate`) are stored strictly in server-only `briefingDeliveryState/{uid}` (`allow read, write: if false;`), and `SettingsView.tsx` renders the verified Google account email read-only.
- **Implemented — Reassignment Consent & Recurring Spawn Hardening (`H2`)**: `firestore.rules` (`isValidAssignmentStatusTransition`) now denies keeping or setting `assignmentStatus == 'accepted'` whenever `assigneeId` changes to a UID `!= request.auth.uid`, while preserving Decline (`'declined'` by `existingData.assigneeId`), reassignment (`'pending'`), Undo-Decline, and self-assignment (`'accepted'`). `buildNextRecurringTaskDoc` (`functions/src/recurringTasks.ts`) preserves `'accepted'` only when self-assigned or already `'accepted'`, otherwise spawning `'pending'`.
- **Implemented — Bounded & Isolated ICS Feed Sync (`H3`)**: `fetchIcsFeedText` enforces a single end-to-end `AbortController` deadline spanning redirects, headers, and body stream reading; `parseIcsCalendar` enforces global iteration/occurrence/VEVENT/COUNT budgets and caches `Intl.DateTimeFormat` instances per timezone; `addIcsCalendarFeed` / `syncIcsCalendarFeeds` enforce per-UID rate limits via server-only `icsSyncRateLimits/{uid}`; and `scheduledGoogleCalendarSync` fans out per-user ICS sync in bounded concurrent batches with per-user deadline isolation.
- **Scheduled (On Hold) — Pre-Launch Multi-Assignee Single-Doc Cutover (`Part 4`, Decision `1B`)**: Single-document multi-assignee model (`assigneeUids`, `completionMode: 'any' | 'each'`, per-UID `assignments`, per-UID server-only `googleCalendarEventIds`).

---

## 6. Intentionally Deferred / Open Items

- **`H1` (Per-user Apps Script bridge tokens)**: `integrations/apps-script/SETUP.md` still uses a shared `BRIDGE_SECRET` for Gmail import (which has no Cloud Function replacement yet) and legacy Apps Script calendar sync. Per-user tokens (or `ScriptApp.getIdentityToken()`) remain open and should be implemented before onboarding untrusted/multi-household bridge users (`bridgeApi` kept disabled for untrusted users at launch).
- **`P2` (Shared runtime schema validation)**: Tasks are written from multiple places (client store, `bridgeApi`, `calendarSync.ts`, `dispatchScheduledReminders`, `deleteUserAccount`, `onTaskWrittenRecurringSpawn`). Full Zod validation across web + functions + rules is deferred due to effort (`M–L`); incremental runtime guards in `normalize.ts` are the current mitigation.
- **`P7` / `P9` (Component/handler tests for `use*Actions` hooks & versioned JS-to-Java bridge)**: Deferred for now; local Java installation is also needed to run `npm run test:rules` locally (currently executed in GitHub Actions CI before deploying `firestore:rules`).
- **Scheduled Reminder / Briefing Query Indexing (Round 5 Low)**: `dispatchScheduledReminders` (5-min `status == 'todo'` scan) and `dispatchMorningBriefings` (15-min `users` scan) will be migrated to indexed `nextReminderAt` / schedule-bucket queries post-launch before user volume grows.
