# Bandwidth — Material 3 Tasks, Notes & Daily Capacity

A cross-platform **Android, Web, and Windows** task & notes app built around personal daily **Bandwidth** — helping you plan realistic days based on time and energy, share tasks cleanly with up to 5 people, and stay organized across every device.

- **Web / PWA:** https://bandwidth-tasks-app.web.app
- **Android APK (latest build):** https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk

---

## Features

### 1. Personal Daily Bandwidth
- **Energy-Aware Capacity**: Calculates each task's **Time × Complexity** (`Low`, `Med`, `High`, `Draining`) as a % of your day, with manual overrides anytime.
- **Strictly Personal**: Your daily Bandwidth is private to you and never shown to other workspace members.
- **At-a-Glance Progress Bar**: Separates **Completed** work from **Open** tasks and optional **Google Calendar events**, highlighting when you approach or exceed your daily cap.
- **Flexible Pacing**: Custom weekday capacities, 1-tap **Low-Energy Day** override, overload nudges with **Push heaviest to tomorrow**, and a customizable metric label in Settings.

### 2. Shared Workspaces & Task Assignment (1–5 Google Accounts)
- **Solo or Small Group**: Works solo or with up to **5 Google accounts** joined via a workspace invite code.
- **1-Tap Accept / Decline**: Assign tasks or notes via avatar chips; recipients can **Accept** (adding it to their day) or **Decline** with an optional note and Undo, while returned tasks land in a dedicated **Declined Assignments** card.
- **Privacy & Notifications**: Opt-in group visibility, strictly **Private** lists/tasks/notes, optional Watchers, and automatic notifications for accepts, declines, and completions.

### 3. Google Calendar Sync & History Analytics
- **Google Calendar 2-Way Sync**: 1-tap OAuth sync on Web and Android brings calendar events into your daily Bandwidth and syncs scheduled tasks both ways.
- **7D / 30D / 90D Bandwidth History**: Top-bar access to KPI cards, an interactive stacked Tasks + Calendar bar chart, and breakdowns by List and Complexity.

### 4. Smart Capture, Notes & Organization
- **Natural-Language Quick Add**: Parse dates, times, durations, complexity, explicit `%`, `@person`, and `#tag` inline as removable smart chips.
- **Focused Views & Planning**: Today (with collapsed Completed section), 7-Day Forecast, All Open Tasks, Custom Lists, Tags, global `Ctrl+K` Search, subtasks, reminders, flexible recurrence, and **TickTick CSV import**.
- **Rich Notes**: Checklists, image attachments, structured custom fields (phone numbers, masked secrets, links, addresses), color tints, and **Convert to Task**.

### 5. Android App, Windows Widget & Material You
- **Native Android App**: **Share-to-Task** from any app (text, links, images), resizable **Bandwidth Today** home widget with opacity control, high-priority **Quick-Add** notification bar, and 1-tap in-app updates.
- **Windows Floating Desktop Widget**: Transparent, always-on-top Electron widget with System Tray menu and `Ctrl+Shift+Space` shortcut.
- **Material You Theme Studio**: Dynamic Material 3 color palettes (8 presets + custom hex), Light/Dark/System modes, and Comfortable/Compact density.

> Want the full breakdown? See the **[Full Feature Guide](FEATURES.md)**.

---

## Quick Start (Local Development)

```powershell
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:5173`. Without `.env.local`, the app runs in local Preview Mode so you can explore everything offline.

## Tests & Production Build

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
```

## Android APK & Sync

```powershell
npm.cmd run build
npx.cmd cap sync android
```

- **1-Tap Cloud APK & Self-Updater**: Every push to `main` builds a signed APK via `.github/workflows/build-android-apk.yml` and publishes it directly to the rolling `android-latest` pre-release:
  `https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk`
  Installed Android devices also detect new builds automatically and offer 1-tap in-app updates (or via **Settings → App Updates → Check for Updates**).
- **Local Build**: Open `android/` in Android Studio and run on a connected device or emulator.

## Windows Desktop Widget

```powershell
npm.cmd --prefix desktop install --allow-scripts=electron
npm.cmd --prefix desktop start
```

## Firebase, Calendar & Gmail Setup

See [`integrations/apps-script/SETUP.md`](integrations/apps-script/SETUP.md) for Cloud Functions, Google Calendar 2-way sync, and Gmail Add-on setup.
