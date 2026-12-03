# Bandwidth — Project Plan & Task Tracker

## Up Next (Features)
*(All planned features completed — add new ideas here!)*

## Bugs & Fixes
- [ ] Verify latest Android APK on physical device: keyboard no longer auto-opens with blank space, top header stays fixed while scrolling, Quick-Add notification stays at top of tray, Completed Today starts collapsed, top-bar History button opens analytics cleanly, Notes Call/Email links launch native dialer/mail, and Morning Briefing alarm fires cleanly.
- [ ] (Optional, when ready for public Google Calendar sync) Submit Google OAuth verification in Google Cloud Console for `calendar.readonly` and `calendar.events` using `https://bandwidth-tasks-app.web.app/privacy.html` and a short demo video (Test Users already work without verification).

## Completed
- [x] **Core Bandwidth App (Web/PWA, Android, Windows Widget):** Personal daily Time × Complexity capacity bar, weekday schedules, Low-Energy Day, overload push-to-tomorrow, custom metric name, and completion celebrations.
- [x] **1–5 User Workspaces & Task Sharing:** Invite-code workspaces, opt-in group visibility, private items, avatar-chip assignments, 1-tap Accept/Decline with Undo, Watchers, Declined Assignments card, and automatic notifications.
- [x] **Capture, Views, Notes & Migration:** Natural-language Quick Add, Today / 7-Day / All Tasks / Lists / Tags / `Ctrl+K` Search / Help Guide, subtasks, reminders, Fixed & After-Completion recurrence, Rich Notes with attachments & custom fields, and TickTick CSV import.
- [x] **Codebase Audit Phases 1–3 (`20d0861`, `d6bb7f0`, `9a5db49`):** Hardened Firestore/Storage rules, Cloud Functions, and Android APK updater; added `ErrorBoundary`, `normalize.ts`, `taskTransitions.ts`, accessible `ModalDialog`, isolated `ToastContext`, modularized store hooks, code-splitting (`<500 kB` chunks), and Vitest suite (10 files, 41 tests).
- [x] **In-App Google Calendar 2-Way Sync (`f843048`):** Spark-compatible client OAuth + REST v3 2-way sync on Web & Android plus `/privacy.html`.
- [x] **Android Share-to-Task & 7D/30D/90D History Analytics (`82bf5eb`):** Native `ACTION_SEND` / `ACTION_SEND_MULTIPLE` intake (text, URLs, up to 4 images) and interactive stacked Tasks + Calendar History view with KPIs and breakdowns.
- [x] **Mobile UX & Polish (`9035394`):** Fixed WebView keyboard double-padding and touch auto-focus, locked fixed vertical top header, upgraded pinned Quick-Add notification to high priority (`v2` channel), collapsed Completed Today by default, and added top-bar History button.
- [x] **GitHub Docs Refresh (`ebe4a7a`):** Updated `README.md` for everyday users and added full `FEATURES.md` guide.
- [x] **Repeating Task Edit & Delete Scope Options:** Added `recurrenceSeriesId` tracking and an accessible 3-option scope picker (*This task only*, *This and all following tasks*, *All instances of the task*) when editing or deleting repeating tasks, with Undo support and unit tests.
- [x] **Clickable Calendar Events:** Stored Google Calendar `htmlLink` during sync with day-view fallback (`getCalendarEventOpenUrl`) and made both Today's Calendar Event rows and `Synced` task badges open directly in the associated calendar app via `openExternalUrl`.
- [x] **Auto-open Keyboard Setting:** Added *Auto-open Keyboard on New Task* toggle under Settings → Dashboard & Layout (`DashboardSettings.autoOpenKeyboardOnNewTask`) wired into `TaskEditorDialog`.
- [x] **Label Text-Flow Fixes:** Replaced inherited `overflow-wrap: anywhere` on mobile `.content-container`/`.m3-card` with `overflow-wrap: break-word` and tightened wrapping/truncation rules on `.btn`, `.chip`, `.meta-badge`, `.bw-pill`, `.field-label`, `.task-title`, `.section-header`, `.nav-item`, and `.mobile-nav-btn`.
- [x] **Private Antigravity Task-List Reader Hook:** Added zero-dependency read-only CLI (`scripts/read-bandwidth-list.mjs`, `npm.cmd run read-list`) querying Firestore REST API v1 using a local gitignored Firebase service account key (`.secrets/firebase-service-account.json`).
- [x] **Notes Special Items Fix:** Auto-committed pending custom fields (with default type labels like `Phone`, `Code`, `Website`) and pending checklist items on note save (`src/lib/noteHelpers.ts`), plus routed `tel:` (`ACTION_DIAL`) and `mailto:` links through `openExternalUrl()` on Android & Web.
- [x] **4-Level Task Priority & Custom Sorting:** Added first-class `none | low | medium | high` priority on tasks with Quick-Add parsing (`p1`–`p3`, `!high`/`!med`/`!low`), flag badges, editor picker, shared `sortTasks()` utility, and persisted sort dropdowns across Today, All Open Tasks, and Lists.
- [x] **Collapsible Group-by-List Views:** Added `CollapsibleListTaskGroups` with persisted collapse state and Settings toggle (`dashboard.groupTasksByList`) for Today and All Open Tasks.
- [x] **Daily Morning Briefing & Notifications:** Added configurable Morning Briefing (`in_app_banner`, `email`, `both`, `off`; default `09:00` local time) with in-app briefing dialog + Settings Preview button, Android `AlarmManager` daily headline notification (`MorningBriefingHelper` / `MorningBriefingReceiver`), and Blaze scheduled Cloud Function (`dispatchMorningBriefings`).

## Notes / Parking Lot
- **Dedicated Project Folder (`Bandwidth App`):** When moving the project into `Projects\Bandwidth App`, keep `AGENTS.md`, `CONTEXT.md`, `PLAN.md`, and `.env.local` in the `Bandwidth App` root (and note that the path contains a space when quoting in PowerShell).
- **Firebase Spark vs. Blaze Plan:** Currently stays 100% on the free Spark plan (client-side Google Calendar OAuth sync + inline data URL fallback for attachments). Upgrading to Blaze later would unlock 24/7 Cloud Functions (`functions/`) and provisioned Firebase Storage buckets.
- **CI / APK Releases:** Every push to `main` automatically rebuilds and updates `bandwidth-latest-debug.apk` on the rolling `android-latest` GitHub pre-release; installed Android devices pick it up via the in-app updater.
