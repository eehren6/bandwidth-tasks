# Bandwidth — Full Feature Guide

A detailed look at everything included in **Bandwidth** across Android, Web/PWA, and Windows.

---

## 1. Personal Daily Bandwidth
- **Time × Complexity Estimation**: Automatically calculates each task's daily Bandwidth % from its duration and complexity (`Low 0.75×`, `Med 1.0×`, `High 1.5×`, `Draining 2.0×`), defaulting to **10%** when left blank. Every estimate can be manually overridden at any time.
- **Strictly Private**: Your daily Bandwidth is always personal and is never visible to other members of your workspace.
- **Dual-Segment Progress Bar**: Separates **Completed** work (solid green) from **Added / Open** tasks (striped primary, shifting amber/red as you approach or exceed your daily cap) alongside optional **Google Calendar events**.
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

## 3. Google Calendar 2-Way Sync & Bandwidth History
- **Built-In Google Calendar 2-Way Sync**: Connect your Google Calendar in one tap on Web or Android to include calendar events in your daily capacity view and sync scheduled tasks back and forth.
- **Optional 24/7 Cloud & Gmail Bridge**: Supports optional Firebase Cloud Functions and Google Apps Script setup for background Calendar syncing and automatic Gmail `To-Task` label imports.
- **7D / 30D / 90D Bandwidth Analytics**: Accessible from the top bar, featuring summary KPI cards, an interactive stacked **Tasks + Calendar** bar chart (tap any day to inspect details), and breakdowns by **List** and **Complexity**.

## 4. Quick Capture, Views & Organization
- **Natural-Language Quick Add**: Parse dates (`tomorrow`, `fri`, `in 3 days`, `dec 5`), times (`2:30pm`), durations (`30m`, `1.5h`), complexity (`low`, `med`, `high`, `draining`), priority (`p1`/`p2`/`p3`, `!high`/`!med`/`!low`, `!!!`/`!!`), explicit `%` (`35%`), `@person`, and `#tag` inline, with removable smart chips for 1-tap undo.
- **Core Views**:
  - **Today**: Daily Bandwidth summary, active tasks with custom sorting and optional collapsible **Group by List**, clickable Google Calendar events, and a **Completed Today** section (collapsed by default with a quick Show/Hide toggle).
  - **7-Day Forecast**: Look ahead across the upcoming week.
  - **All Open Tasks**: Full task list with search, custom sorting, filtering, and optional collapsible **Group by List**.
  - **Custom Lists & Tags**: Organize with custom icons, colors, sort orders, and grouping.
  - **Global Search (`Ctrl+K`)** and an **in-app Help & User Guide**.
- **4-Level Task Priority & Custom Sorting**: Set `None`, `Low`, `Medium`, or `High` priority flags on any task (or inline via Quick Add) and sort Today, All Open Tasks, and Lists by Priority, Time, Due Date, Bandwidth, Title, or Newest — with a persisted default sort in Settings.
- **Daily Morning Briefing & Notifications**: Once-a-day briefing (default 9:00 AM, adjustable local time) recapping yesterday's completed Bandwidth and today's + upcoming tasks. Choose **In-App Digest + Headline Banner**, **Email Digest** (via Blaze Cloud Function), **Both**, or **Disabled**, with a 1-tap **Preview Briefing** button in Settings and native Android scheduled alarm notifications.
- **Overdue Handling & Undo**: Reschedule overdue tasks quickly, and use floating Undo toasts on actions like completing, declining, or deleting.
- **Subtasks, Reminders & Recurrence**: Add inline subtasks with progress bars, attach images directly to tasks, set reminders with browser/push notifications, and schedule repeating tasks using either **Fixed Calendar** (custom intervals and specific weekdays) or **After Completion** recurrence, with 3-option scope editing/deleting (*This task*, *This & following*, *All instances*).
- **TickTick CSV Import**: Import existing tasks, notes, lists, tags, subtasks, checklists, and recurrence directly from a TickTick backup CSV in Settings.

## 5. Rich Notes
- **Checklists & Attachments**: Add interactive checklists and image attachments with full-screen lightbox preview (pending checklist items and custom fields auto-save cleanly when you save a note).
- **Structured Custom Fields**: Store tap-to-call phone numbers (`ACTION_DIAL` on Android), masked secrets/codes, URLs, email addresses, and Google Maps links — with automatic default labels when left blank.
- **Visual Organization & Conversion**: Apply color tints to notes and convert any note directly into an actionable task in one tap.

## 6. Cross-Platform Apps, Sync & Widgets
- **Real-Time Multi-Device Sync & Offline Preview**: Live Firebase sync keeps tasks, notes, and lists up to date across Android, Web/PWA, and Windows — plus a local Preview Mode so anyone can try the app without signing in.
- **Native Android App (`android/`)**:
  - Edge-to-edge layout with proper system-bar and keyboard handling.
  - **Share-to-Task**: Share links, text, or images from any Android app directly into a new Bandwidth task.
  - **Bandwidth Today Home Widget**: Resizable home-screen widget with a live **25%–100%** background opacity slider in Settings.
  - **Quick-Add Notification Bar**: Optional high-priority pinned notification with `+ Task` and `+ Note` shortcuts.
  - **1-Tap In-App Updates**: Automatically detects new releases and installs updates directly from Settings.
- **Windows Floating Desktop Widget (`desktop/`)**: Frameless, transparent Electron widget with adjustable opacity, always-on-top pin, System Tray menu, and global `Ctrl+Shift+Space` shortcut.
- **Themes & Display**: 8 color presets plus custom hex colors, Light/Dark/System appearance modes, and Comfortable/Compact density options.
