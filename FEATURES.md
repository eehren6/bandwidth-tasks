# Bandwidth — Full Feature Guide

A detailed look at everything included in **Bandwidth** across Android, Web/PWA, and Windows.

---

## 1. Personal Daily Bandwidth
- **Time × Complexity Estimation**: Automatically calculates each task's daily Bandwidth % from its duration and complexity (`Low 0.75×`, `Med 1.0×`, `High 1.5×`, `Draining 2.0×`), defaulting to **10%** when left blank. Every estimate can be manually overridden at any time.
- **Strictly Private**: Your daily Bandwidth is always personal and is never visible to other members of your workspace.
- **Dual-Segment Progress Bar & Compact Hero**: Separates **Completed** work (solid green) from **Added / Open** tasks (striped primary, shifting amber/red as you approach or exceed your daily cap) alongside optional **Google Calendar events**, with detailed breakdown stats and daily capacity adjustments tucked into a collapsible **More info & adjustments** panel underneath the bar.
- **Flexible Daily Schedules**: Configure custom capacity targets for each day of the week, or toggle a 1-tap **Low-Energy Day** override whenever you want a lighter target.
- **Overload Assistance**: Soft overload warnings include a 1-tap **Push heaviest to tomorrow** action to rebalance your day quickly.
- **Actual Effort Tracking**: Adjust a task's actual Bandwidth % inline upon completion so your history reflects real effort.
- **Custom Terminology**: Rename "Bandwidth" to any metric label you prefer in Settings.

## 2. Shared Workspaces & Task Assignment (1–5 Google Accounts)
- **Flexible Group Size**: Use Bandwidth solo or with up to **5 Google accounts** (couples, households, or small teams) joined via a workspace invite code.
- **Opt-In Visibility & Private Items**: Each member controls whether others can browse their shared tasks, and any list, task, or note can be marked strictly **Private** (owner-only).
- **Avatar-Chip Assignment**: Assign tasks or notes to workspace members directly from the editor or Quick Add (`@person`).
- **1-Tap Accept / Decline Workflow**: Recipients see an incoming assignment card where they can **Accept** (adding the task to their day and Bandwidth) or **Decline** with an optional note and a floating **Undo** option.
- **Declined Assignments & Watchers**: Returned tasks appear in a dedicated **Declined Assignments** card for easy reassignment or rescheduling. Assigners can also stay on as a **Watcher** and receive automatic notifications when tasks are accepted, declined, or completed.
- **Live Collaborative Sync & Conflict Resolution**: Shared notes and tasks (e.g., live grocery checklists) display a **`Live`** badge when open, sync checklist/subtask taps and additions immediately in real time, auto-merge non-conflicting edits via 3-way merge, ask permission before overwriting conflicting dirty edits (`Load Theirs`, `Keep Both`, `Keep Mine`), and send throttled shared-update notifications only when the item isn't already open on the recipient's screen ([Real-Time Sync Guide](docs/REALTIME_SYNC.md)).

## 3. Calendar Sync (Google & Apple `.ics`) & Bandwidth History
- **Google Calendar 2-Way Sync (Blaze Cloud Functions)**: Connect Google Calendar in one tap on Web or Android for permanent offline OAuth with automatic 15-minute background sync, optional auto-sync on app start, multi-calendar import picker, configurable destination task calendar, real-time task push (**Automatic** or per-task **Add to Cal** button, with a `✓` prefix on completed tasks), timestamp-based 2-way conflict resolution, and clickable calendar events that open directly in your calendar app.
- **Apple Calendar & External `.ics` (`webcal://`) Feeds**: Subscribe to any Apple iCloud Public Calendar or external `.ics` feed to pull read-only appointments into daily Bandwidth every 15 minutes (fetched server-side and stored privately).
- **Optional Gmail `To-Task` Bridge**: Supports an optional Google Apps Script bridge (`integrations/apps-script/`) for automatic Gmail `To-Task` label imports.
- **7D / 30D / 90D Bandwidth Analytics**: Accessible from the top bar, featuring summary KPI cards, an interactive stacked **Tasks + Calendar** bar chart (tap any day to inspect details), and breakdowns by **List** and **Complexity**.

## 4. Quick Capture, Views & Organization
- **Natural-Language Quick Add**: Parse dates (`tomorrow`, `fri`, `in 3 days`, `dec 5`, `someday`), times (`2:30pm`), durations (`30m`, `1.5h`), complexity (`low`, `med`, `high`, `draining`), priority (`p1`/`p2`/`p3`, `!high`/`!med`/`!low`, `!!!`/`!!`), explicit `%` (`35%`), `@person`, and `#tag` inline, with removable smart chips for 1-tap undo.
- **Core Views**:
  - **Today**: Daily Bandwidth summary, active tasks with custom sorting and optional collapsible **Group by List**, clickable Google Calendar events, and a **Completed Today** section (collapsed by default with a quick Show/Hide toggle).
  - **7-Day Forecast**: Look ahead across the upcoming week with segmented Tasks + Calendar capacity bars, explicit calendar event counts & Bandwidth %, and clickable day cards that open a focused single-day view of that day's tasks and calendar events.
  - **All Open Tasks**: Full task list with search, custom sorting, filtering, and optional collapsible **Group by List**.
  - **Someday**: Dedicated bucket for parked ideas and low-urgency tasks (kept out of Today, Overdue, All Open Tasks, and daily Bandwidth), with 1-tap **Today** promotion, Quick Add `someday` parsing, and collapsible Someday sections inside Lists.
  - **Favorite Custom Lists, Per-List Defaults & Tags**: Organize with custom icons, colors, sort orders, and grouping, star **Favorite Lists** so they always pin to the top, and set optional **Default New Task Settings** per list (Difficulty, Scheduled Date, Assignee, and Tags).
  - **Global Search (`Ctrl+K`)**, **single-screen Settings with sticky jump-to-section navigation** (*Profile & Workspace*, *Bandwidth*, *Appearance & Layout*, *Alerts & Android*, *Calendar Sync*, *Import & Data*), and an **in-app Help & User Guide**.
- **4-Level Task Priority, Custom & Manual Sorting**: Set `None`, `Low`, `Medium`, or `High` priority flags on any task (or inline via Quick Add) and sort Today, All Open Tasks, and Lists by Priority, Time, Due Date, Bandwidth, Title, or Newest — or enable **Manual Sorting of Today's Tasks** in Settings to drag tasks above or below each other with persisted custom order.
- **Daily Morning Briefing & Notifications**: Once-a-day briefing (default 9:00 AM, adjustable local time) recapping yesterday's completed Bandwidth and today's + upcoming tasks. Choose **In-App Digest + Headline Banner**, **Email Digest** (via Blaze Cloud Function & Gmail SMTP), **Both**, or **Disabled**, with a 1-tap **Preview Briefing** button in Settings and native Android scheduled alarm notifications.
- **Overdue Handling, Swipe Actions & Undo**: Reschedule overdue tasks quickly, swipe left on any task card to **Archive** or **Delete** (with confirmation first), and use floating Undo toasts on actions like completing, archiving, declining, or deleting.
- **Subtasks, Reminders & Recurrence**: Add inline subtasks with progress bars, attach images directly to tasks, set reminders with browser/push notifications, and schedule repeating tasks using either **Fixed Calendar** (custom intervals, specific weekdays, and automatic archival of missed past occurrences so History stays accurate without cluttering Overdue) or **After Completion** recurrence, with 3-option scope editing/deleting (*This task*, *This & following*, *All instances*).
- **CSV Export & Universal CSV Import**: Export all visible tasks, notes, subtasks, custom fields, lists, and tags to a single CSV spreadsheet from **Settings → Import & Data** (downloads on Web/Desktop or opens the Android share/save sheet), and import tasks & notes from TickTick, Todoist, Microsoft To Do, Google Tasks, Asana, Trello, Bandwidth, or any matching CSV export.
- **Google Drive Snapshot Sync (for Gemini)**: Optionally connect Google Drive under **Settings → Import & Data** (`drive.file` scope — access to a single app-created `Bandwidth Snapshot.txt` file only) so Gemini can read your personal Bandwidth, tasks, calendar events, and optional notes via `@Google Drive` or a **Gemini Gem**. Supports optional ~15-minute debounced auto-sync after task/note changes (plus automatic daily midnight rollover), manual **Sync Now**, toggles for Notes and Private items, and automatic `[REDACTED]` masking of all secret/masked note fields.

## 5. Rich Notes
- **Dedicated Note Lists / Folders**: Organize notes into their own custom Note Lists (name, description, color, icon, favorites, private/shared) right inside the Notes view — kept completely separate from Task Lists.
- **Checklists, Bulk Paste & File Attachments (up to 10 MB)**: Add interactive checklists — including **Bulk Checklists** by pasting any multi-line, bulleted, numbered, or Markdown checkbox list directly into the checklist field — plus image attachments (full-screen lightbox preview) and general file attachments up to **10 MB** (PDFs, documents, spreadsheets, etc.) with 1-tap open on Web and Android.
- **Structured Custom Fields**: Store tap-to-call phone numbers (`ACTION_DIAL` on Android), masked secrets/codes, URLs, email addresses, and Google Maps links — with automatic default labels when left blank.
- **Visual Organization & Conversion**: Apply color tints to notes and convert any note directly into an actionable task in one tap.

## 6. Cross-Platform Apps, Sync & Widgets
- **Real-Time Multi-Device Sync & Offline Preview**: Live Firebase sync keeps tasks, notes, and lists up to date across Android, Web/PWA, and Windows — plus a local Preview Mode so anyone can try the app without signing in.
- **Native Android App (`android/`)**:
  - Edge-to-edge layout with proper system-bar and keyboard handling.
  - **Share In & Share Out**: Share links, text, or images from any Android app (or Web Share Target) directly into a **New Task** or **New Note**, and tap the **Share** button inside any Task or Note window to send its description, subtasks, or custom fields to any messaging or email app.
  - **Home-Screen Widgets**: Resizable **Bandwidth Today** widget with a **Main Widget Display List** selector (choose **Today** or any List — tapping the widget opens that view and `+` pre-selects that list) plus a live **25%–100%** background opacity slider in Settings, alongside a compact **Bandwidth Note** widget for pinning any individual note (displaying its name and a `+` shortcut for 1-tap editing).
  - **Quick-Add Notification Bar**: Optional high-priority pinned notification with `+ Task` and `+ Note` shortcuts.
  - **Bandwidth Voice Launcher**: Optional toggleable `"Bandwidth Voice"` app-drawer icon & home-screen shortcut (1-tap or `"Hey Google, open Bandwidth Voice"`) that captures spoken tasks with natural-language parsing and configurable save behavior (**Review first**, **Say "save"** to auto-save & close, or **Always auto-save**).
  - **1-Tap In-App Updates**: Automatically detects new releases and installs updates directly from Settings.
- **Windows Floating Desktop Widget (`desktop/`)**: Frameless, transparent Electron widget with adjustable opacity, always-on-top pin, System Tray menu, and global `Ctrl+Shift+Space` shortcut.
- **Themes & Display**: 8 color presets plus custom hex colors, Light/Dark/System appearance modes, and Comfortable/Compact density options.
- **Account & Privacy Control**: In-app **Delete Account & Data** flow (with 1-tap CSV export before deletion) under **Settings → Profile & Workspace**, plus dedicated Privacy Policy (`/privacy.html`) and Terms of Service (`/terms.html`).
