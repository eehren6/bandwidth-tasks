# Bandwidth — Material 3 Tasks, Notes & Daily Capacity

A cross-platform **Android, Windows, and Web** task & notes app built with **React, TypeScript, Material 3 (Material You)**, **Capacitor**, and **Firebase**, designed around personal daily **Bandwidth** capacity planning (Time × Complexity as % of your day).

**Live Web / PWA:** https://bandwidth-tasks-app.web.app

---

## Key Features

### Personal Daily Bandwidth Engine
- **Auto-calculated Workload**: Converts estimated **Time × Complexity** (`Low 0.75×`, `Med 1.0×`, `High 1.5×`, `Draining 2.0×`) into a % of your active day (defaults to **10%** when blank), always manually overridable.
- **Strictly Personal**: Your daily Bandwidth meter is private to you — never shared with other workspace members.
- **Dual-Segment Daily Bar**: Visually separates **Completed** (solid green) from **Added / Open** (striped primary, shifting amber/red near or over your daily cap) and optional **Calendar events**.
- **Flexible Capacity**: Custom per-weekday capacity schedules, 1-tap **Low-Energy Day** override, soft overload warnings with 1-tap **Push heaviest to tomorrow**, inline actual-% adjustment on completion, and a renameable metric label in Settings.

### Flexible Workspaces (1–5 Google Accounts)
- **Solo, Couple, Household, or Small Team**: Works great solo or with up to **5 Google accounts** joined via a workspace invite code.
- **Opt-In Task Visibility & Private Items**: Each member chooses whether others can browse their tasks, and any list, task, or note can be marked strictly **Private**.
- **Task Assignments with Accept / Decline**: Assign tasks to any workspace member; recipients see a prominent incoming banner and can **Accept** (counting toward their Bandwidth) or **Decline** with an optional note sent back to the assigner.

### Smart Capture, Views & Notes
- **Natural-Language Quick Add**: Type dates (`tomorrow`, `fri`, `in 3 days`, `dec 5`), times (`2:30pm`), durations (`30m`, `1.5h`), difficulty (`low`, `med`, `high`, `draining`), explicit `%` (`35%`), `@person`, and `#tag` — each detected token appears as a chip with 1-tap `×` undo.
- **All Core Views**: **Today**, **7-Day Forecast**, **All Open Tasks** (with search, sort, and filters), **Notes**, **Custom Lists**, **Tags**, **7D / 30D / 90D Bandwidth Analytics & History** (stacked Tasks + Calendar trend chart, KPI cards, and List/Complexity breakdowns), global **`Ctrl+K` Search**, and an **in-app Help & User Guide**.
- **Rich Notes**: Checklists, image attachments with lightbox preview, custom fields (masked phone numbers with tap-to-call, masked secrets/codes, URLs, emails, Maps addresses), color tints, and **Convert to Task**.
- **Tasks, Subtasks & Recurrence**: Custom lists (icons, colors, sort, grouping), inline subtasks with progress bars, reminders, and both **Fixed Calendar** (custom intervals + specific weekdays) and **After Completion** recurrence modes.
- **TickTick CSV Import**: Import tasks, notes, lists, tags, subtasks, checklists, and recurrence directly from a TickTick backup CSV in Settings.

### Cross-Platform Apps & Widgets
- **Native Android App (`android/`)**: Capacitor Android app with edge-to-edge system bar insets, native **Android Share-to-Task** (`Share → Bandwidth` for links, text, and images/screenshots), a resizable **Bandwidth Today** home-screen widget (with live **25%–100% background opacity** slider in Settings), and an optional **persistent Quick-Add notification bar** (`+ Task` / `+ Note`). Automated debug APK builds run on GitHub Actions.
- **Windows Floating Desktop Widget (`desktop/`)**: Frameless transparent Electron widget (`?widget=1`) with opacity slider, always-on-top pin, System Tray menu, and global `Ctrl+Shift+Space` shortcut.
- **Material You Theme Studio**: Official `@material/material-color-utilities` HCT dynamic color palettes (8 presets + custom seed hex), Light/Dark/System modes, and Comfortable/Compact density.
- **Google Calendar 2-Way Sync & Gmail Bridge**: Built-in **1-tap Google Calendar OAuth 2-way sync** (Spark-plan friendly, Web & Android) plus optional Firebase Cloud Functions (`functions/`) and Google Apps Script bridge (`integrations/apps-script/`) for 24/7 background Calendar sync and Gmail `To-Task` label auto-import.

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
