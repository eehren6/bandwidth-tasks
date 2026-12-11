# Bandwidth Tasks — Round 4 Review Response Plan

> **Status**: Implemented (including all Reviewer Feedback revisions)  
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

---

## Reviewer Feedback on This Plan (against `903c496`)

The plan covers every Round 4 finding and the priorities are right. Two of the proposed rule changes would break the app as written and need revising before implementation.

### Must change before implementing

1. **`N3` rule change would break every user's assignee listener.**
   * The assignee listener (`src/data/useFirestoreSubscriptions.ts:350`) queries only `where('assigneeId', '==', uid)` with no `householdId` filter.
   * Firestore rules are not filters: a query the rules can't prove safe is rejected entirely. Requiring `isWorkspaceMember(resource.data.householdId)` for assignees would make that whole listener fail for everyone, not just departed members.
   * **Revise**: add `where('householdId', '==', hhId)` to the assignee query (and to the owner query, if the membership requirement also applies to owners) in the same change. Add a rules test that runs the actual listener query, not just single-document reads.

2. **`N13` rule as written would lock many existing tasks.**
   * The proposed rule requires `assignmentStatus` to be present whenever the editor isn't the assignee and the current status isn't `'accepted'`. A missing field counts as "not accepted".
   * **Affected tasks**: Gmail-created tasks never set `assignmentStatus` (`functions/src/index.ts:363-385`), and older tasks may not have it either.
   * **Effect**: non-assignees would be denied on every edit of those tasks, including unrelated fields. Unassigned tasks would be uneditable by everyone (`request.auth.uid` is never `null`).
   * **Also blocked**: the owner reassigning a declined task to a third member, which changes the status from `declined` to `pending`.
   * **Revise**: compare with `get('assignmentStatus', null)` on both sides. Only when the value changes (including removal), allow:
     * `'accepted'` and `'declined'` only when `request.auth.uid == request.resource.data.assigneeId`;
     * `'pending'` only when `assigneeId` changes in the same write.

     Separately, set `assignmentStatus: 'accepted'` on bridge-created tasks, and consider a one-time backfill of missing statuses.

### Additions

* **`N9`**: registering a new token isn't enough. Also unsubscribe the old push registration at `/`, and `arrayRemove` the old token from `fcmTokens`. Otherwise sends to that token keep reporting success, so it's never pruned.
* **`N10`**: inspecting Gradle won't settle this. It needs native Google sign-in tested on a device with an R8 release build before the signing cutover.
* **`N5`**: rotation alone doesn't retire the legacy 4-character codes. Either reject codes shorter than 10 characters in `joinWorkspaceByCode`, or rotate them all once with a migration.
* **`N2` Option A**: agreed. The plan should state two side effects of the server trigger:
  * **Offline lag**: a completion made offline won't show the next occurrence until the device syncs.
  * **Client spawning must stop**: the reopen-cleanup path must move server-side too, so the client and the trigger don't both spawn. The rules can then forbid client spawns. This also fixes the `N11` multi-device spawn race.
* **Deploy order**: this round is mostly rule changes, but rules tests run only in CI. Deploy `firestore:rules` only after CI's rules job passes on that commit, or install a JDK so `npm run test:rules` runs locally first.
* **Not covered by the plan**: the smaller `N11` items, tests for the four new `use*Actions` hook modules, and `H1` / `R4`.

### Fine as proposed

* **`N12`**: only set `'accepted'` when the person completing is the assignee, with unit and rules tests.
* **User profiles**: remove client `delete` on `users/{uid}` and add the `create` membership check. The household doc is written before the profile in bootstrap (`useFirestoreSubscriptions.ts:132-141`), so `isWorkspaceMember` works at first sign-in.
* **Membership checks in `bridgeApi` and `calendarSync.ts`.**
* **`N16` polish**: the `emailVerified` check and keeping weekdays.
* **`N15`**: the approach is right.
* **`P3`**: the migration plan is fine.
