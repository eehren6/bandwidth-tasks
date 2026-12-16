# Bandwidth — Tasks, Notes & Daily Capacity

A cross-platform **Android, Web, and Windows** task & notes app built around daily **Bandwidth** — helping you plan realistic days based on time and energy, share tasks cleanly with up to 5 people, and stay synced across every device.

- **Try on Web / PWA:** https://bandwidth-tasks-app.web.app (works offline in Preview Mode, no sign-in required to explore)
- **Download Android APK (latest):** https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk
- **Full Feature Guide:** [Read the complete feature breakdown →](FEATURES.md)

---

## Features

### 1. Daily Bandwidth
- **Energy-Aware Capacity**: Estimates each task's **Time × Complexity** (`Low`, `Med`, `High`, `Draining`) as a % of your day, with manual overrides anytime.
- **At-a-Glance Progress Bar**: Shows **Completed** work, **Open** tasks, and optional **Google Calendar events** together so you can see when your day is full.
- **Flexible Pacing**: Custom weekday capacities, 1-tap **Low-Energy Day** override, overload nudges with **Push heaviest to tomorrow**, and a customizable metric name in Settings.

### 2. Shared Workspaces & Task Assignment (1–5 Google Accounts)
- **Solo or Small Group**: Use Bandwidth on your own or with up to **5 Google accounts** joined via an invite code.
- **1-Tap Accept / Decline**: Assign tasks or notes via avatar chips; recipients can **Accept** (adding it to their day) or **Decline** with an optional note and Undo, while returned tasks appear in a dedicated **Declined Assignments** card.
- **Privacy & Updates**: Opt-in group visibility, private lists/tasks/notes, optional Watchers, and automatic notifications for accepts, declines, and completions.

### 3. Calendar Sync (Google & Apple `.ics`) & History Analytics
- **Google Calendar 2-Way Sync (Blaze Cloud Functions)**: Permanent offline OAuth with automatic 15-minute background sync, real-time task push (Automatic or per-task **Add to Cal** button; completed tasks get a `✓` prefix), timestamp-based 2-way conflict resolution, optional auto-sync on app start, and a multi-calendar picker in Settings.
- **Apple Calendar & External `.ics` (`webcal://`) Feeds**: Paste any Apple iCloud Public Calendar or external `.ics` feed link to pull read-only appointments into daily Bandwidth every 15 minutes (server-side SSRF-hardened fetcher, stored privately in `calendarSecrets`).
- **7D / 30D / 90D Bandwidth History**: Quick access from the top bar to KPI cards, an interactive stacked Tasks + Calendar chart, and breakdowns by List and Complexity.

### 4. Quick Capture, Tasks & Rich Notes
- **Natural-Language Quick Add**: Type dates, times, `someday`, durations, complexity, priority (`p1`–`p3` / `!high`), explicit `%`, `@person`, and `#tag` inline as removable smart chips.
- **Everyday Organization**: Today (with collapsed Completed section and optional **drag-and-drop manual sorting**), 7-Day Forecast, All Open Tasks, dedicated **Someday** bucket, optional collapsible **Group by List**, 4-level **Priority** flags & custom sorting, **Favorite** Custom Lists (pinned to top), **Swipe-to-Archive/Delete** (with confirmation + Undo), Tags, global `Ctrl+K` Search, single-screen **Settings** with jump-to-section navigation, overdue rescheduling, subtasks, reminders, flexible recurrence (with series edit/delete scope), **CSV Workspace Export**, and **Universal CSV Task Import** (TickTick, Todoist, Asana, Trello, Microsoft To Do, Google Tasks, etc.).
- **Daily Morning Briefing**: Configurable once-a-day recap of yesterday's performance and upcoming tasks (default 9:00 AM) delivered via in-app digest + headline banner, scheduled Android notification, and/or Blaze Cloud Function email (Gmail SMTP).
- **Rich Notes, Note Lists & File Attachments**: Organize notes in dedicated **Note Lists / Folders**, add interactive checklists (with **bulk paste** from multi-line or bulleted lists), attach images or general files up to **10 MB** (PDFs, docs, etc., click-to-open on Web & Android), store structured custom fields (tap-to-call phone numbers, masked secrets, links, addresses), apply color tints, and **Convert to Task**.

### 5. Cross-Platform Apps & Widgets
- **Real-Time Sync**: Changes stay synced live across Android, Web/PWA, and Windows.
- **Native Android App**: **Share to Task or Note** from any app (text, links, images) and **Share Out** task/note descriptions & custom fields to any app, resizable **Bandwidth** home-screen widget (displaying **Today** or any chosen List with direct deep-linking) + compact **Individual Note** widget, high-priority **Quick-Add** notification bar, toggleable **Bandwidth Voice** launcher & home-screen shortcut (with Review / Say "save" / Auto-save modes), and 1-tap in-app updates.
- **Windows Floating Desktop Widget**: Transparent, always-on-top desktop widget with System Tray menu and `Ctrl+Shift+Space` shortcut.

> Want every detail? See the **[Full Feature Guide](FEATURES.md)**.

---

<details>
<summary><strong>Developer Setup & Self-Hosting</strong></summary>

### Quick Start (Local Development)

```powershell
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:5173`. Without `.env.local`, the app runs in local Preview Mode so you can explore everything offline.

### Tests & Production Build

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
```

### Android APK & Sync

```powershell
npm.cmd run build
npx.cmd cap sync android
```

- **1-Tap Cloud APK & Self-Updater**: Every push to `main` builds a signed APK via `.github/workflows/build-android-apk.yml` and publishes it directly to the rolling `android-latest` pre-release:
  `https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk`
  Installed Android devices also detect new builds automatically and offer 1-tap in-app updates (or via **Settings → App Updates → Check for Updates**).
- **Local Build**: Open `android/` in Android Studio and run on a connected device or emulator.

### Windows Desktop Widget

```powershell
npm.cmd --prefix desktop install --allow-scripts=electron
npm.cmd --prefix desktop start
```

### Firebase, Calendar & Gmail Setup

See [`integrations/apps-script/SETUP.md`](integrations/apps-script/SETUP.md) for Cloud Functions, Google Calendar 2-way sync, and Gmail Add-on setup.

</details>
