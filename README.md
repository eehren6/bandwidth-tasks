# Bandwidth — Tasks, Notes & Daily Capacity

A cross-platform **Android, Web, and Windows** task & notes app built around daily **Bandwidth** — helping you plan realistic days based on time and energy, share tasks cleanly with up to 5 people, and stay synced across every device.

- **Try on Web / PWA:** https://bandwidth-tasks-app.web.app (works offline in Preview Mode, no sign-in required to explore)
- **Download Android APK (latest):** https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk
- **Full Feature Guide:** [Read the complete feature breakdown →](FEATURES.md)
- **Real-Time Sync & Notifications:** [How live shared sync & conflict resolution work →](docs/REALTIME_SYNC.md)

---

## Features

### 1. Daily Bandwidth
- **Energy-Aware Capacity**: Estimates each task's **Time × Complexity** (`Low`, `Med`, `High`, `Draining`) as a % of your day, with manual overrides anytime.
- **At-a-Glance Progress Bar**: Shows **Completed** work, **Open** tasks, and optional **Google Calendar events** together so you can see when your day is full.
- **Flexible Pacing**: Custom weekday capacities, 1-tap **Low-Energy Day** override, overload nudges with **Push heaviest to tomorrow**, and a customizable metric name in Settings.

### 2. Shared Workspaces & Task Assignment (1–5 Google Accounts)
- **Solo or Small Group**: Use Bandwidth on your own or with up to **5 Google accounts** joined via an invite code.
- **1-Tap Accept / Decline**: Assign tasks or notes via avatar chips; recipients can **Accept** (adding it to their day) or **Decline** with an optional note and Undo, while returned tasks appear in a dedicated **Declined Assignments** card.
- **Privacy & Updates**: Opt-in group visibility, private lists/tasks/notes, optional Watchers, **live real-time shared checklists** with 3-way conflict resolution, and smart throttled notifications when shared items change while closed.

### 3. Calendar Sync & History Analytics
- **Google Calendar 2-Way Sync**: Background 15-minute sync, automatic or per-task **Add to Cal** push (`✓` on completion), multi-calendar selection, and 2-way conflict resolution.
- **Apple Calendar & `.ics` Feeds**: Subscribe to Apple iCloud or external `webcal://` calendars to factor read-only events into daily Bandwidth.
- **7D / 30D / 90D History**: Interactive stacked Tasks + Calendar charts, KPI cards, and breakdowns by List and Complexity.

### 4. Quick Capture, Tasks & Rich Notes
- **Natural-Language Quick Add**: Type dates, times, `someday`, durations, complexity, priority (`p1`–`p3`), `%`, `@person`, and `#tag` inline as removable smart chips.
- **Everyday Organization**: Today (with optional **drag-and-drop manual sort**), 7-Day Forecast, All Open Tasks, **Someday**, **Favorite Lists** with per-list defaults, collapsible **Group by List**, 4-level **Priority**, **Swipe-to-Archive/Delete**, subtasks, flexible recurrence, `Ctrl+K` Search, **CSV Export / Universal Import**, and optional **Google Drive Snapshot Sync** (`Bandwidth Snapshot.txt`) for querying your tasks & notes in **Gemini** (`@Google Drive` / Gems).
- **Daily Morning Briefing**: Scheduled once-a-day recap delivered via in-app banner, Android notification, and/or email (Gmail SMTP).
- **Rich Notes**: Dedicated **Note Lists**, interactive checklists (with bulk paste), image & **10 MB file attachments**, structured custom fields, color tints, and 1-tap **Convert to Task**.

### 5. Cross-Platform Apps & Widgets
- **Real-Time Sync**: Live sync across Android, Web/PWA, and Windows, plus offline Preview Mode.
- **Native Android App**: **Share In & Share Out**, resizable **Bandwidth** & **Individual Note** home-screen widgets, **Quick-Add** notification bar, **Bandwidth Voice** launcher, and 1-tap in-app updates.
- **Windows Desktop Widget**: Transparent, always-on-top floating widget with System Tray menu and `Ctrl+Shift+Space` shortcut.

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
