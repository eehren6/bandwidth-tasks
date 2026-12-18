# Real-Time Collaborative Sync & Shared-Item Notifications

Bandwidth supports real-time live syncing for shared **Notes** and **Tasks** (such as a live household grocery list or shared trip checklist), paired with safe 3-way conflict resolution and noise-free notifications.

---

## 1. How Real-Time Sync Works

### Household-Level Live Listeners
- Firestore `onSnapshot` listeners in `src/data/useFirestoreSubscriptions.ts` remain active whenever the app is open on any screen (`Today`, `Lists`, `Notes`, `Settings`, etc.).
- Changes saved by another workspace member arrive automatically within ~200–500ms without requiring a manual refresh.
- When a device wakes from background/offline state, Firestore automatically reconnects and applies missed updates.

### Live Sync Inside Open Editors (`NoteEditorDialog` & `TaskEditorDialog`)
When editing an existing **shared** note or task (at least 2 distinct workspace participants and `isPrivate === false`):
- A green **`Live`** badge (`LiveSyncBadge`) appears in the dialog header, briefly switching to **`Updated by <Name>`** whenever a remote edit merges in.
- **Instant Checklist & Subtask Sync:** Checking off, adding, or removing checklist items (Notes) or subtasks (Tasks) immediately merges against the latest live state and pushes to Firestore — no need to tap **Save** and close the dialog while shopping or working through a list.
- **Subtle Visual Cue:** Items toggled or added remotely briefly highlight in soft green (~2.2s) so you can see your partner's updates in real time.
- **Accurate Dirty Tracking:** Live-synced checklist/subtask actions and auto-merged remote fields update the dialog's baseline snapshot, so closing the dialog afterwards won't falsely prompt to discard unsaved changes.

---

## 2. 3-Tier Conflict Resolution (`src/lib/realtimeMerge.ts`)

Both editors track the baseline state captured when the dialog opened (`baseFieldsRef`) and run a pure **3-way merge** (`baseline` vs. `local draft` vs. `incoming remote`) whenever a teammate saves an update:

| Tier | Scenario | Behavior |
| --- | --- | --- |
| **Tier 1 — Silent Auto-Merge** | Disjoint fields edited (e.g., you edit `Title` while a teammate adds a checklist item), OR disjoint checklist/subtask toggles, additions, and deletions (merged by item `id`). | Auto-merged cleanly in place with **zero prompts**. Baseline advances automatically. |
| **Tier 2 — Inline Conflict Banner** | A teammate updates the **same field** you currently have unsaved local edits in (e.g., both editing `Note body` or the same checklist item's text). | **Local edits are never silently overwritten.** A non-blocking `RealtimeConflictBanner` appears at the top of the dialog with `Load <Name>'s`, `Keep Both` (for text fields), and `Keep Mine`. |
| **Tier 3 — Pre-Save Permission Check** | You tap **Save** while an unresolved conflict exists (or if a newer remote edit arrived right before Save). | Save pauses and asks explicit permission before overwriting (`Overwrite with Mine`, `Load <Name>'s`, `Keep Both`, or `Back to Editing`). Choosing `Keep Both` on text fields appends `--- <Name>'s update ---` below your text so nothing is lost. |

---

## 3. Shared-Item Notifications (Noise-Free Gating)

Notifications are strictly scoped so users are only alerted when it is genuinely useful:

### Eligibility Rules
- **Shared items only:** Never fires for `isPrivate: true` items or solo items.
  - **Notes:** Requires `!isPrivate` and ≥ 2 distinct participants across `ownerId` + `assignedUserIds`.
  - **Tasks:** Requires `!isPrivate` and ≥ 2 distinct participants across `ownerId`, `assigneeId`, `sharedAssigneeIds`, and `watcherUids`.
- **Never notifies the author:** Every edit stamps `updatedByUid` on the document; recipients always exclude `updatedByUid`.
- **Membership verified:** Cloud Functions verify every recipient is still in `households/{householdId}.memberUids` before sending.

### Suppressed When Already Open
- `src/lib/activeEditorRegistry.ts` tracks currently open `note:<id>` and `task:<id>` dialogs on the client without triggering React re-renders.
- If the receiving user already has that note or task open, foreground alerts (`useTaskAlertEffects.ts`) are suppressed and the update streams directly into the open editor instead.

### Cooldowns & Throttling
- **Foreground alerts (`src/data/useTaskAlertEffects.ts`):** Toast + browser/Android notification throttled to at most once every **2 minutes** per item (skipping task states already handled by dedicated assignment/completion alerts).
- **Background FCM pushes (`functions/src/sharedUpdateNotifications.ts`):**
  - `onNoteWrittenSharedUpdate` (`notes/{noteId}`) and `onTaskWrittenSharedUpdate` (`tasks/{taskId}`) send FCM pushes via `admin.messaging().sendEachForMulticast` and prune dead tokens automatically.
  - Uses a transactional per-item, per-recipient cooldown stored in the server-only collection `sharedUpdateNotifCooldowns/{kind}_{itemId}_{recipientUid}` (locked in `firestore.rules` with `allow read, write: if false;`):
    - **5-minute cooldown** for routine edits and checkbox toggles (so rapid grocery shopping taps don't spam the recipient).
    - **30-second cooldown** with item-specific messaging (e.g., `Sam added "Eggs" to Groceries`) when a new checklist item or subtask is added.

---

## 4. Key Files & Tests

- **Pure 3-Way Merge Engine:** `src/lib/realtimeMerge.ts` (`src/lib/realtimeMerge.test.ts`)
- **Open-Editor Registry:** `src/lib/activeEditorRegistry.ts`
- **Live Sync UI Components:** `src/components/RealtimeSyncBanner.tsx`, `src/components/NoteEditorDialog.tsx`, `src/components/TaskEditorDialog.tsx`
- **Foreground Alert Effects:** `src/data/useTaskAlertEffects.ts`
- **Background FCM Triggers:** `functions/src/sharedUpdateNotifications.ts` (`functions/test/sharedUpdateNotifications.test.mjs`)
- **Security Rules Lock:** `firestore.rules` (`sharedUpdateNotifCooldowns/{docId}`)
