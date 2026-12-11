# Bandwidth Tasks — Round 4 Review Response Plan

> **Status**: Proposed plan (no code modified yet)  
> **Baseline commit**: `e6cc884` (`main`)

Here is a concrete, prioritized plan responding to every suggestion in **Round 4** of the code review.

---

## Phase 1 — Fix Immediate Regression & Rule Bypasses (`N12`, `N13`, `N14`, `N3`, `N16`)

1. **`N12` (High — Owner completing a pending/declined task assigned to someone else)**
   * **Root cause**: `completeOrReopenTask` (`src/lib/taskTransitions.ts`) unconditionally writes `assignmentStatus: 'accepted'`, which `firestore.rules` now rejects when the completer isn't `assigneeId`.
   * **Fix**: In `completeOrReopenTask`, only set `assignmentStatus: 'accepted'` when `creatorUid === target.assigneeId`; otherwise leave `target.assignmentStatus` unchanged.
   * **Tests**: Add unit test in `taskTransitions.test.ts` and a rules test in `tests/firestore.rules.test.mjs` for an owner completing a pending task assigned to another member.

2. **`N13` (Medium — `H2` bypass via deleting `assignmentStatus`)**
   * **Root cause**: `firestore.rules` only blocks writing `'accepted'`, so a non-assignee can delete `assignmentStatus` and let `normalize.ts` default it to `'accepted'`.
   * **Fix**: In `firestore.rules` (`tasks` `update`), when `resource.data.get('assignmentStatus', null) != 'accepted'` and `request.auth.uid != request.resource.data.get('assigneeId', null)`, require `'assignmentStatus' in request.resource.data && request.resource.data.assignmentStatus == resource.data.assignmentStatus`.
   * **Tests**: Add a negative rules test attempting `deleteField()` on `assignmentStatus` as a non-assignee.

3. **`N14` & `N3` (Medium — Profile delete/recreate `householdId` bypass & departed member task access)**
   * **Root cause**: `users/{uid}` still allows client `delete` + `create` with any `householdId`; `bridgeApi` / `calendarSync.ts` trust `user.householdId` without checking `memberUids`; and `tasks` rules still grant read/write via `resource.data.assigneeId == request.auth.uid` even after a member leaves the workspace.
   * **Fix**:
     * In `firestore.rules`: remove client `allow delete` on `users/{uid}` (account deletion is server-only via `deleteUserAccount`), require `request.resource.data.householdId == null || isWorkspaceMember(request.resource.data.householdId)` on `users/{uid}` `create`, and require `isWorkspaceMember(resource.data.householdId)` on `tasks` read/update/delete even for `assigneeId`.
     * In `functions/src/index.ts` (`bridgeApi`) and `functions/src/calendarSync.ts`: verify `households/{householdId}.memberUids.includes(uid)` before trusting `user.householdId`.
   * **Tests**: Add negative rules tests for deleting `users/{uid}`, creating `users/{uid}` with a foreign `householdId`, and a departed member trying to read/edit tasks in their old workspace.

4. **`N16` (Low — Quick Polish)**
   * Require `authUser.emailVerified === true` in `calendarSync.ts` (`H4`), and document the Android single-Google-account trade-off in `docs/ARCHITECTURE_DECISIONS.md`.
   * Preserve `existingTask.recurrence.weekdays` (including `undefined`) in `TaskEditorDialog.tsx` instead of defaulting imported weekly rules to Mon/Wed/Fri.

---

## Phase 2 — Android & Push Migration (`N15`, `N9`, `N10`)

1. **`N15` (Medium — Android 13+ Morning Briefing permission on default-enabled path)**
   * Remove the duplicate `syncAndroidMorningBriefing` call with generic `"Good morning!"` text from `SettingsView.tsx` so `App.tsx` remains the sole writer of the real headline/body.
   * In `App.tsx`, track a one-time `localStorage` flag (`bw_briefing_perm_asked_<uid>`). On Android 13+ when Morning Briefing is enabled (`'in_app_banner'` or `'both'`) and the flag hasn't been set, pass `requestPermission: true` once (immediately setting the flag so it never loops), and reset the flag only if the user explicitly switches from `'off'` back to enabled in Settings.

2. **`N9` (Medium — Migrate existing web push users to the new `/firebase-cloud-messaging-push-scope` SW)**
   * On app load, if `currentUser.notificationsEnabled && Notification.permission === 'granted'` and a one-time migration flag (`bw_fcm_scope_v2`) isn't set, silently call `registerPushToken()` and `arrayUnion` the refreshed token onto `users/{uid}.fcmTokens`, then set the flag.

3. **`N10` (Medium — Verify native Google Sign-In runtime libs before release signing)**
   * Inspect `android/variables.gradle` and `@capacitor-firebase/authentication` Gradle config to confirm whether `rgcfaIncludeGoogle = true` is needed so R8 release builds don't strip/omit `play-services-auth`.

---

## Phase 3 — Product Decisions & Follow-Up Enhancements (`N2`, `N5`, `P3`)

1. **`N2` (Recurring task ownership on cross-member completion) — *Needs decision***
   * **Option A (Recommended)**: Move next-occurrence spawning for recurring tasks to a small Cloud Function trigger (on `tasks/{taskId}` transitioning `todo → done`). That preserves the original `ownerId` and `'accepted'` status cleanly without weakening `firestore.rules`, and eliminates multi-device spawn races.
   * **Option B**: Keep client-side spawning as-is (completer becomes owner of the next occurrence).

2. **`N5` (Invite code rotation & expiring legacy 4-char codes)**
   * Add a `rotateWorkspaceInviteCode` Cloud Function callable (with a "Rotate Code" button in Settings) that generates a fresh 10-character code, updates `households/{id}.inviteCode`, writes `/invites/{newCode}`, and deletes `/invites/{oldCode}`.

3. **`P3` (Realize re-render reduction from the store split)**
   * Optionally split `useSettingsActions` out of `useCalendarProfileActions`, and migrate action-heavy / non-list components (e.g., `QuickAddBar`, `AppShell`, modal triggers) from `useAppStore()` to `useAppActions()` so state updates stop re-rendering them.

---

## Verification Plan (Once Implemented)

* Run `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd --prefix functions test`, `npm.cmd run build`, and `npm.cmd run test:e2e`.
* Update `docs/ARCHITECTURE_DECISIONS.md` and `AGENTS.md` to match the final state before committing, pushing, and deploying `firestore:rules,functions,hosting`.
