# Round 5 Pre-Store-Submission Implementation Plan

**Source Review:** Round 5 Pre-Store-Submission Review (`HEAD 4b2e182`, 2026-12-30)  
**Target:** Google Play Store release (`app.bandwidth.tasks`), Google OAuth verification, security hardening, client data-loss fixes, and pre-launch Multi-Assignee single-document redesign.

---

## Locked Architectural Decisions

| Decision | Choice | Rationale |
|---|---|---|
| **1. Multi-Assignee Timing (Part 4)** | **1B — Build Single-Doc Multi-Assignee Before Play Launch** | Because the current user base is still small/private, completing the schema cutover (`assigneeUids`, `assignments`, `completionMode`, `googleCalendarEventIds`) *before* public Play Store release avoids long-term legacy-client compatibility overhead and eliminates all copy-model defects (`D3` + defects 1–7) at launch. Requires a full adversarial rules, functions, and E2E pass before submitting the Play AAB. |
| **2. Morning Briefing Email Recipient (`H1`)** | **2A — Lock Strictly to Verified Firebase Auth Email** | Disallows arbitrary client-written `morningBriefing.emailTo` addresses; always delivers briefings and test emails exclusively to the user's verified Firebase Auth email (`request.auth.token.email` / `admin.auth().getUser(uid).email` with `emailVerified === true`). Zero open-relay/SMTP-abuse surface with minimal complexity. |
| **3. Distribution Build Split (`S1`, `S2`)** | **Gradle Product Flavors (`play` / `sideload`)** | Keeps the rolling sideload APK (`android-latest`) with in-app self-updater (`REQUEST_INSTALL_PACKAGES`) while stripping all updater code, manifest permissions, and `apk_updates` FileProvider paths from the Play Store AAB (`bundlePlayRelease`). |
| **4. ADR Maintenance** | **Update `docs/ARCHITECTURE_DECISIONS.md` Every Phase** | Per `AGENTS.md`, each phase updates `docs/ARCHITECTURE_DECISIONS.md` with implemented architectural invariants, tradeoffs, and updated deferred items. |

---

## Execution Workflow (Per Phase)

Every phase runs on its own feature branch off `main` (never committing directly to `main`):
1. Branch off `main` (`feat/...` or `fix/...`).
2. Author any `firestore.rules` changes through the `firestore-rules-author` specialist workflow and pair them with negative regression tests in `tests/firestore.rules.test.mjs`.
3. Add negative/adversarial unit tests in `functions/test/` and `src/**/*.test.ts` for every security, sync, and data-loss fix.
4. Update `docs/ARCHITECTURE_DECISIONS.md`, `PLAN.md`, `FEATURES.md`, and `README.md` where applicable.
5. Verify `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test`, and `npm.cmd --prefix functions test` locally, push, open PR against `main`, confirm CI `quality-checks` (including Firestore Emulator rules tests & Playwright E2E), run independent PR diff review, and merge.

---

## Phase 1 — Play Store & Google OAuth Verification Blockers (`S1–S6` + Polish)
*Branch: `feat/play-store-readiness`*

### Deliverables
- **`S1` Play vs. Sideload Gradle Product Flavors (`android/app/build.gradle`)**
  - Add `flavorDimensions "distribution"` with `play` and `sideload` product flavors.
  - Expose `buildConfigField "boolean", "SELF_UPDATE", "false"` (`play`) / `"true"` (`sideload`).
  - Move `REQUEST_INSTALL_PACKAGES` out of `android/app/src/main/AndroidManifest.xml` into `android/app/src/sideload/AndroidManifest.xml` (and verify merged Play manifest has no `REQUEST_INSTALL_PACKAGES`).
  - Split `apk_updates` `<cache-path>` into `android/app/src/sideload/res/xml/file_paths.xml` so Play builds do not declare an APK update cache path.
  - Compile the APK download/installer implementation only into the `sideload` Java source set (`src/sideload/...`) with a no-op stub in `src/play/...` so Play static scanning never sees installer/self-update code.
  - Expose `selfUpdateSupported` through `BandwidthBridgePlugin` so `src/lib/updater.ts`, `src/App.tsx`, and `src/components/SettingsView.tsx` hide update checks and UI on Play builds.
- **Manifest & Repo Hygiene**
  - Set `android:exported="false"` on `VoiceCaptureActivity` in `android/app/src/main/AndroidManifest.xml` (keeping `<activity-alias android:name=".BandwidthVoiceLauncher" android:exported="true" android:enabled="false">` intact).
  - Uncomment `*.jks` and `*.keystore` in `android/.gitignore`.
- **`S2` CI Play AAB + Sideload APK Split (`.github/workflows/build-android-apk.yml`)**
  - Keep the rolling `android-latest` pre-release job building the `sideload` flavor (`assembleSideloadRelease` / `assembleSideloadDebug`).
  - Add a `build-play-aab` job running `./gradlew lintPlayRelease bundlePlayRelease` that fails fast if `ANDROID_RELEASE_KEYSTORE_B64` is missing and uploads `app-play-release.aab` as a GitHub Actions artifact.
- **`S4` Web Account-Deletion URL (`public/delete-account.html`)**
  - Create `/delete-account.html` detailing in-app deletion steps, exactly what data is deleted vs. retained in shared workspaces, and developer contact email for web deletion requests.
  - Link `/delete-account.html` from `public/privacy.html`, `public/terms.html`, and the unauthenticated landing/login view.
- **`S5` Comprehensive Privacy Policy (`public/privacy.html`) & Public Landing Info**
  - Rewrite `public/privacy.html` to accurately cover all data collection/storage/processors for Play Data Safety & OAuth verification: Firebase Auth, Cloud Firestore, Firebase Storage attachments, Sentry error telemetry (opaque UID only, PII scrubbing), FCM push tokens, 1–5 user workspace sharing, Gmail-bridge metadata (`gmailSource`), TickTick/CSV imports, ICS calendar feeds, morning briefing email, retention periods, and developer contact.
  - Add a concise public app overview section + Privacy / Terms / Delete Account links to the unauthenticated landing screen at `/` so OAuth reviewers can inspect app purpose without signing in.
- **`S6` Account Deletion Storage Cleanup & Solo Household Retirement (`functions/src/index.ts`)**
  - Update `deleteUserAccount` to clean up Firebase Storage attachments safely:
    - Solo workspace: delete the entire `workspaces/${householdId}/` prefix via `admin.storage().bucket().deleteFiles({ prefix })`.
    - Shared workspace: collect `storagePath`s from the departing user's deleted private tasks/notes, reference-count against all remaining tasks and notes in the household, and delete only files not referenced by any remaining shared item (avoiding breaking images on shared tasks/notes that stay in the workspace). Document this behavior explicitly on `public/delete-account.html`.
  - Retire emptied solo households **in place** (`memberUids: []`, `memberEmails: []`, `inviteCode: ''`) instead of deleting `households/${householdId}`, preventing predictable `ws-${uid.slice(0, 8)}` recreation and Storage attachment takeover.
  - Add unit/mock tests in `functions/test/` covering solo prefix deletion, shared-workspace reference-counted deletion (preserving shared attachments), and solo household retirement.
- **Dead Client OAuth Cleanup (`src/lib/googleCalendar.ts`)**
  - Remove `requestGoogleCalendarAccessToken` and `saveStoredCalendarToken` (violates server-only Calendar rule; unused in app). Keep `clearStoredCalendarToken()` and pure mapping helpers; update `src/lib/googleCalendar.test.ts`.
  - Audit `functions/src/calendarSync.ts` scope usage to verify whether `calendar.events` + `calendar.calendarlist.readonly` suffices or if `calendar.readonly` is required for read-only/subscribed calendars.
- **ADR Update**: Add Play/Sideload flavor split & `S6` Storage/household retirement record to `docs/ARCHITECTURE_DECISIONS.md`.

---

## Phase 2 — High-Severity Security Fixes (`H1–H3`)
*Branch: `fix/security-round5-high`*

### Deliverables
- **`H1` Close Briefing Email Relay & Client-Resettable Send State (Decision 2A)**
  - **Server (`functions/src/index.ts`)**:
    - Ignore client-supplied `morningBriefing.emailTo` for delivery; resolve recipient strictly from `admin.auth().getUser(uid)` requiring `emailVerified === true` and non-empty `email`.
    - In `sendTestBriefingEmail`, deliver exclusively to `request.auth.token.email` (requiring `request.auth.token.email_verified === true`); remove `mb.emailTo` from the allowlist.
    - Move `lastEmailSentDate` and `lastPushSentDate` out of client-writable `users/{uid}` into a server-only collection `briefingDeliveryState/{uid}`.
  - **Rules (`firestore.rules`)**: Lock `match /briefingDeliveryState/{uid} { allow read, write: if false; }`.
  - **Client (`SettingsView.tsx`, `types.ts`)**: Display the signed-in Google account email as read-only for Morning Briefing Email delivery (removing arbitrary email address input).
  - **Tests**: Negative tests in `functions/test/` (spoofed `emailTo` ignored, unverified email rejected, client cannot reset send state) and `tests/firestore.rules.test.mjs` (`briefingDeliveryState` client read/write denied).
- **`H2` Enforce Assignee Consent on Reassignment & Recurring Spawn**
  - **Rules (`firestore.rules`)**: Update `isValidAssignmentStatusTransition` so that whenever `assigneeId` changes to a UID `!= request.auth.uid`, keeping or setting `assignmentStatus == 'accepted'` is **denied** — while continuing to allow `assignmentStatus == 'declined'` when `request.auth.uid == existingData.assigneeId` (Decline returning task to assigner) and `assignmentStatus == 'pending'` on reassignment / Undo-Decline.
  - **Server (`functions/src/recurringTasks.ts`)**: Stop hard-coding `assignmentStatus: 'accepted'` in `buildNextRecurringTaskDoc`; preserve `'accepted'` only when the completed task was already accepted by `assigneeId` (or self-assigned `ownerId === assigneeId`), otherwise spawn as `'pending'`.
  - **Tests**: Negative rules test (owner reassigning an `'accepted'` task to another member while preserving `'accepted'` → denied), positive rules tests confirming **Decline** and **Undo-Decline** still pass, plus `functions/test/` recurring spawn tests.
- **`H3` Isolate & Bound ICS Feed Sync**
  - **End-to-End Deadline (`functions/src/icsSync.ts`)**: Maintain a single `AbortController` timeout spanning both `fetch()` and body stream reading (never `clearTimeout` before reading response body).
  - **Parser Budgets & TZ Cache (`functions/src/icsParser.ts`)**: Enforce a strict global per-file iteration and occurrence cap, bound `COUNT` expansion loops, and cache `Intl.DateTimeFormat` instances per timezone.
  - **Rate Limiting**: Add server-only `icsSyncRateLimits/{uid}` (`allow read, write: if false;`) throttling `syncIcsCalendarFeeds` and `addIcsCalendarFeed`.
  - **Scheduled Fan-Out (`functions/src/calendarSync.ts`)**: Decouple scheduled ICS sync from a single sequential loop across all users — fan out per-user sync (Pub/Sub / Cloud Tasks or bounded per-user isolation with explicit `timeoutSeconds`) so one malicious/slow feed cannot stall other users.
  - **Tests**: Adversarial tests for oversized `COUNT`, slow/oversized response body, and per-UID rate limiting.
- **ADR Update**: Record `H1–H3` invariants in `docs/ARCHITECTURE_DECISIONS.md`.

---

## Phase 3 — Client Data-Loss Fixes (`D1`, `D2`) & Medium/Low Security (`M1–M3`)
*Branch: `fix/data-loss-and-medium-security`*

*(Note: `D3` copy-model `sharedAssigneeIds` stripping is superseded by Phase 5 under Decision 1B.)*

### Deliverables
- **`D1` Attachment Deletion Reconciliation on Conflict ("Use Theirs")**
  - In `src/components/TaskEditorDialog.tsx` and `src/components/NoteEditorDialog.tsx`, compute Storage deletions at commit time as `initialAttachments − finalCommittedAttachments` instead of flushing `pendingDeletions`, and include the committed task/note in `storagePath` reference-counting so "Use Theirs" never deletes an image referenced by the saved document.
  - Add unit tests covering conflict resolution ("Use Theirs" / "Keep Both") with attachments.
- **`D2` Safe List Deletion ("Delete Tasks")**
  - In `src/data/useNoteListTagActions.ts`, delete only tasks where `ownerId === me && assigneeId === me`; move all other visible tasks to the resolved fallback list ID (`fallbackId` — preferring the household's non-private `'General'` list or first remaining non-private list, matching `Task.listId: string`).
  - Batch Firestore writes via `writeBatch` (`<= 450` ops/chunk) and wire Undo restoration.
  - Add a server trigger `onDocumentDeleted('lists/{listId}')` in `functions/src/index.ts` to re-home any other member's private tasks whose `listId` referenced the deleted list to the household's fallback list ID (non-private `'General'` or first remaining non-private list; if none exist, create a non-private `'General'` list on demand rather than writing `''` or `null`).
- **`M1` Impersonation & Notification Spam Guards**
  - **`firestore.rules`**: Enforce `request.resource.data.updatedByUid == request.auth.uid` **only when `'updatedByUid' in request.resource.data.diff(resource.data).affectedKeys()`** as the rule backstop, and audit/update all client task/note write paths (including list-delete moves, accept/decline, and batch updates) to stamp `updatedByUid: currentUserUid` so M3 notifications always attribute the actual actor; cap array lengths (`watcherUids`, `sharedAssigneeIds`, `reminders`, `subtasks`, `tags`, `attachments`).
  - **Server**: Add per-actor notification rate limits in shared-update triggers.
- **`M2` Recurring Reopen Delete Verification (`functions/src/recurringTasks.ts`)**
  - On `done → todo` reopen cleanup, verify `spawned.householdId === after.householdId && spawned.ownerId === after.ownerId && spawned.recurrenceSeriesId === seriesId` before deleting `task-${seriesId}_${spawnedDate}`.
- **`M3` Eliminate False Server-Write "X Updated" Notifications**
  - Skip creates (`!beforeSnap.exists`) in `onTaskWrittenSharedUpdate` / `onNoteWrittenSharedUpdate`.
  - Stamp server-originated writes (`dispatchScheduledReminders`, `recurringTasks`, `bridgeApi`, `deleteUserAccount`) with `updatedByUid: 'system'` (or `null`), and only emit shared-update pushes when `updatedByUid` is a real workspace member UID stamped by a client edit.
- **Low Rules Hardening (`firestore.rules`)**
  - Enforce owner-only `isPrivate` transitions on `tasks`, `notes`, and `lists` (matching `noteLists`), preventing non-owners from flipping shared items to `isPrivate: true`.
- **Tests**: Negative rules tests for `M1` (`updatedByUid` spoofing, array size caps, non-owner `isPrivate` flip) and `functions/test/` tests for `M2`, `M3`, and list-delete orphan re-homing.

---

## Phase 4 — Server-Only Recurrence Rollover & Realtime Editor Correctness (`D4–D6`)
*Branch: `fix/recurrence-rollover-and-editor-sync`*

### Deliverables
- **`D4` Server-Only Missed-Recurrence Rollover**
  - Move missed fixed-schedule recurrence rollover in live Firebase mode to a scheduled Cloud Function (retaining client `rolloverExpiredRecurringTasks` only for Preview/Demo mode) so multi-device/multi-member clients never race on deterministic occurrence IDs or flip `ownerId` / `assignmentStatus`.
  - **Timezone-correctness**: Evaluate rollover per task using the **assignee's** `users/{uid}.timezone` (falling back to owner's timezone, then `'UTC'`), archiving an occurrence as missed **only** once that user's local `YYYY-MM-DD` date is strictly greater than `scheduledDate`. Add DST transition and international date-line (`UTC+14` / `UTC-12`) unit tests.
- **`D5` Content-Based Conflict Detection (Remove `updatedByUid === me` Shortcut)**
  - In `TaskEditorDialog.tsx` and `NoteEditorDialog.tsx`, replace the `updatedByUid === me` echo-skip with a normalized content diff against the dialog's base snapshot so edits from the same user on another device or server writes are never silently clobbered.
  - Exclude server-managed reminder `sent` flag transitions from triggering spurious conflict banners.
- **`D6` Remove Pre-Save Subtask Side-Effects**
  - Remove live Firestore writes on subtask checkbox toggles inside an open `TaskEditorDialog` before Save, ensuring Cancel cleanly reverts and recurring series edits always honor the `this / following / all` scope prompt.
- **Attachment Cleanup on Task/Note Deletion**
  - When deleting a task or note, delete unreferenced `storagePath` attachments from Firebase Storage (reference-counted against remaining workspace tasks/notes).
- **Tests**: Unit tests for `D4`, `D5`, `D6`, and Storage refcount cleanup on delete.

---

## Phase 5 — Multi-Assignee Single-Doc Redesign (Part 4, Pre-Launch under Decision 1B)
*Branch: `feat/multi-assignee-single-doc`*

### Target Data Model
```ts
interface Task {
  // Existing fields...
  assigneeId: string;              // Primary assignee (assigneeUids[0]) for back-compat
  assigneeUids: string[];          // Always includes assigneeId; 1–5 entries; query key
  completionMode: 'any' | 'each';  // Default 'any' ("Anyone" vs "Everyone")
  assignments: {
    [uid: string]: {
      status: 'pending' | 'accepted' | 'declined';
      declineReason?: string | null;
      completedAt?: string | null;       // Used when completionMode === 'each'
      actualBandwidthPct?: number | null;
    };
  };
  googleCalendarEventIds?: { [uid: string]: string }; // Server-written only
}
```

### Deliverables
1. **Schema, Normalization & Two-Step Backfill (`src/types.ts`, `src/lib/normalize.ts`, `functions/src/index.ts`)**
   - Add `assigneeUids`, `completionMode`, `assignments`, and `googleCalendarEventIds` to `Task`.
   - Normalize legacy docs on read (`assigneeUids = [assigneeId]`, `assignments = { [assigneeId]: { status: assignmentStatus ?? 'accepted' } }`, `completionMode = 'any'`).
   - **Strict rollout order** (prevents hiding/denying unbackfilled docs):
     1. Deploy composite index `(householdId ASC, assigneeUids ARRAY_CONTAINS)` and transitional rules using `resource.data.get('assigneeUids', [resource.data.assigneeId])` while keeping the `assigneeId ==` query fallback active.
     2. Deploy and run the one-off backfill callable across all existing tasks to populate `assigneeUids`, `assignments`, and `completionMode` on every doc (do **not** heuristically auto-merge legacy copy sets).
     3. Verify zero unbackfilled task docs remain, then switch client listeners to `where('assigneeUids', 'array-contains', uid)` and tighten rules to require `assigneeUids`.
   - Remove the multi-copy creation loops in `TaskEditorDialog.tsx` and `QuickAddBar.tsx`; write a single task doc with `assigneeUids` + `assignments`.
2. **Firestore Security Rules, Single-Doc Decline & Composite Indexes (`firestore.rules`, `firestore.indexes.json`)**
   - Add composite index `(householdId ASC, assigneeUids ARRAY_CONTAINS)`.
   - **Redefine Decline for the single-doc model**: Declining writes **only** `assignments[uid].status = 'declined'` (+ `declineReason`) and does **not** mutate `assigneeId` or `assigneeUids` (preserving `assigneeId == assigneeUids[0]` and `affectedKeys().hasOnly([request.auth.uid])`). Both primary and secondary assignees decline via the exact same path; the Declined Assignments card queries tasks with any `assignments[uid].status === 'declined'` where the viewer is `assignedByUid` or `ownerId`, allowing the assigner/owner to reassign or remove the declined member.
   - Update `tasks` rules (via `firestore-rules-author`):
     - Read/update/delete: `request.auth.uid in resource.data.get('assigneeUids', [resource.data.assigneeId])` (tightened to `resource.data.assigneeUids` post-backfill).
     - Enforce `assigneeUids.size() >= 1 && assigneeUids.size() <= 5` and `assigneeId == assigneeUids[0]`.
     - Validate all UIDs in `assigneeUids` are household members **only when `assigneeUids` changes** (preserving departed-member editability).
     - Require newly added non-self assignees to enter `assignments[uid].status == 'pending'`.
     - Restrict non-owner `assignments` edits so whenever `'assignments' in request.resource.data.diff(resource.data).affectedKeys()`, `request.resource.data.assignments.diff(resource.data.assignments).affectedKeys().hasOnly([request.auth.uid])`.
     - Keep `googleCalendarEventIds` immutable from client SDK.
   - Add full adversarial rules test suite in `tests/firestore.rules.test.mjs` (primary assignee declining, secondary assignee declining, Undo-Decline, non-owner editing another member's `assignments` entry, adding an assignee as `'accepted'`, departed-member task edits, `googleCalendarEventIds` tampering, `> 5` assignees).
3. **Queries, Bandwidth & Transitions (`useFirestoreSubscriptions.ts`, `src/lib/bandwidth.ts`, `src/lib/taskTransitions.ts`)**
   - Switch assigned tasks listener to `where('householdId', '==', hhId)` + `where('assigneeUids', 'array-contains', uid)`.
   - Update `isActionableTask()` and Bandwidth calculation so open load counts for each assignee with `accepted`/`pending` status, and completed credit goes to the completer (`'any'`) or each completer (`'each'`) — strictly personal per user.
   - Update pure transition helpers in `src/lib/taskTransitions.ts` for per-person Accept, Decline, Complete (`any` vs `each`), Reopen, and scoped Undo patches (`assignments.{uid}`).
4. **Calendar Sync, Recurrence, Notifications & Account Deletion (`functions/src/`)**
   - **`calendarSync.ts`**: Replace single `googleCalendarEventId` with per-UID `googleCalendarEventIds` map using deterministic ID derived from `taskId + uid` (`b` + 32 lowercase hex within base32hex `[a-v0-9]`); diff `assigneeUids` on task writes to create/update/delete per-person Google Calendar events with per-UID ownership checks.
   - **`recurringTasks.ts`**: Single series for all assignees; spawn copies `assigneeUids` and resets `assignments[uid]` (preserving `'accepted'` for members who accepted the series, `'pending'` otherwise).
   - **Notifications & Briefings**: Fan out once per task write to `assigneeUids ∪ watcherUids ∪ owner − actor`; emit per-assignee Accept/Decline/Complete notifications; update briefing queries to `assigneeUids array-contains`.
   - **`deleteUserAccount`**: Remove departing UID from `assigneeUids` and `assignments` (reassigning `assigneeId` to remaining member if needed) rather than only checking `assigneeId`.
5. **UI, Widgets & CSV (`src/components/`, `src/lib/dataExport.ts`, `src/lib/ticktickImport.ts`, `src/lib/androidBridge.ts`)**
   - Add `Anyone / Everyone` (`completionMode`) selector in `TaskEditorDialog` when `> 1` assignee is selected.
   - Display per-person status badges on avatar chips, per-person Declined Assignment card, and scoped Undo.
   - Update `syncWidgetData` (Android widget), CSV export/import round-trip tests, and Playwright E2E tests.
6. **ADR & Docs**: Record the single-doc multi-assignee architecture, migration strategy, and deprecation of `sharedAssigneeIds` / `assignmentStatus` in `docs/ARCHITECTURE_DECISIONS.md`, `FEATURES.md`, and `PLAN.md`.

---

## Manual / Console Prerequisites (Outside the Repo)

Complete these in Play Console, Firebase Console, and Google Cloud Console before submitting the Play AAB:
- [ ] **`S3` Play App Signing & Firebase SHA Registration**: Enroll in Play App Signing; register both the **Play App Signing** key and **Upload Key** SHA-1/SHA-256 fingerprints on Firebase Android app `1:769721903842:android:a48af34f1c6ab4fed94cbb`; refresh `google-services.json` and update GitHub Secrets (`ANDROID_GOOGLE_SERVICES_JSON_B64`, `ANDROID_RELEASE_KEYSTORE_B64`, `ANDROID_RELEASE_KEYSTORE_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, `ANDROID_RELEASE_KEY_PASSWORD`).
- [ ] **Google OAuth Verification**: Confirm domain ownership of `bandwidth-tasks-app.web.app` in Google Search Console under the GCP project owner; record the Calendar OAuth demo video and submit per-scope justifications.
- [ ] **Play Console Data Safety & Account Deletion URL**: Enter `https://bandwidth-tasks-app.web.app/delete-account.html` and match Data Safety declarations to the updated `public/privacy.html`.
- [ ] **GCP API Key Restrictions**: Restrict the public Firebase Web API key by HTTP referrer + Android package/SHA-1.
- [ ] **Physical Device R8 Release Verification**: Test native Google Sign-In, widgets, voice capture, and attachments on a real Android device using the signed R8 release build before Play submission.

---

## Deferred Post-Launch Scale Items (Tracked in `ARCHITECTURE_DECISIONS.md` §5)
- Replace full `status == 'todo'` reminder scan (every 5 min) and full `users` briefing scan (every 15 min) with indexed `nextReminderAt` / scheduled-bucket queries before user volume grows.
- Per-user Apps Script bridge tokens (`H1` from prior review; keep `bridgeApi` disabled for untrusted users at launch).
