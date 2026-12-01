# Bandwidth — Material 3 Tasks, Notes & Daily Capacity

A friendly, cross-platform **Android, Web, and Windows** task & notes app built around **personal daily Bandwidth** — helping you plan realistic days based on your time and energy, collaborate kindly with up to 5 people, and celebrate getting things done without burning out.

- **Web / PWA:** https://bandwidth-tasks-app.web.app
- **Android APK (1-tap latest build):** https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk

---

## What Makes Bandwidth Special

### 1. Personal Daily Bandwidth (Plan by Energy, Not Just Hours)
- **Effort-Aware Capacity**: Automatically estimates each task's **Time × Complexity** (`Low 0.75×`, `Med 1.0×`, `High 1.5×`, `Draining 2.0×`) as a % of your active day (defaulting to **10%** when blank), and lets you override any percentage manually anytime.
- **Strictly Private to You**: Your daily Bandwidth is always personal — it is never shared with or visible to other workspace members.
- **Clear Dual-Segment Progress Bar**: See **Completed** work (solid green) alongside **Added / Open** tasks (striped primary, shifting amber/red near or over your cap) and optional **Google Calendar events**.
- **Kind, Flexible Pacing**: Set custom capacities for each day of the week, toggle a 1-tap **Low-Energy Day** whenever you need a lighter target, get gentle overload nudges with 1-tap **Push heaviest to tomorrow**, fine-tune actual effort when completing a task, and even rename "Bandwidth" to any term you prefer in Settings.
- **Feel-Good Celebrations**: Enjoy a cheerful mini confetti pop when checking off a task, plus a full twin-cannon confetti celebration banner whenever your completed Bandwidth hits **≥ 90%** of your daily goal.

### 2. Respectful Task Sharing & Collaboration (1–5 Google Accounts)
- **Solo, Couple, Household, or Small Team**: Works beautifully on your own or with up to **5 Google accounts** connected via a simple workspace invite code.
- **1-Tap Accept or Decline**: Assign tasks or notes using avatar chips. Recipients get a clear incoming request card where they can **Accept** (counting toward their own day) or **Decline** with an optional note and floating **Undo** — plus a dedicated **Declined Assignments** card so returned tasks are easy to handle.
- **Privacy First & Helpful Updates**: Opt in or out of sharing your task list with the group, mark any list, task, or note strictly **Private**, optionally stay on as a **Watcher**, and receive automatic notifications when shared tasks are accepted, declined, or completed.

### 3. Google Calendar 2-Way Sync & History Insights
- **1-Tap Google Calendar 2-Way Sync**: Connect your Google Calendar directly in the app (Web & Android) to factor calendar events into your daily Bandwidth and keep scheduled tasks synced both ways.
- **7D / 30D / 90D Bandwidth History & Analytics**: One tap from the top bar opens rich **KPI cards**, an interactive **stacked Tasks + Calendar bar chart** (tap any day to inspect details), and **List & Complexity** breakdowns to help you spot healthy patterns over time.

### 4. Effortless Capture, Rich Notes & Everyday Organization
- **Natural-Language Quick Add**: Type naturally — dates (`tomorrow`, `fri`, `in 3 days`, `dec 5`), times (`2:30pm`), durations (`30m`, `1.5h`), complexity (`low`, `med`, `high`, `draining`), explicit `%` (`35%`), `@person`, and `#tag` automatically turn into smart chips with 1-tap `×` undo.
- **Focused, Calm Views**: **Today** (with completed tasks neatly collapsed by default behind a quick **Show / Hide** toggle), **7-Day Forecast**, **All Open Tasks** (search, sort, filter), **Custom Lists** (custom icons, colors, sorting, and grouping), **Tags**, global **`Ctrl+K` Search**, and an **in-app Help & User Guide**.
- **Rich Notes**: Checklists, image attachments with lightbox preview, custom fields (tap-to-call phone numbers, masked secrets/codes, URLs, emails, and Maps addresses), color tints, and 1-tap **Convert to Task**.
- **Subtasks, Reminders & Flexible Recurrence**: Inline subtasks with progress bars, reminders, and both **Fixed Calendar** (custom intervals + specific weekdays) and **After Completion** repeating schedules.
- **Smooth TickTick Import**: Bring over your tasks, notes, lists, tags, subtasks, checklists, and recurrence from a TickTick backup CSV right inside Settings.

### 5. Native Android, Windows Widget & Material You Design
- **Native Android App (`android/`)**: Built for mobile with edge-to-edge layout, **Share-to-Task** (`Share → Bandwidth` from any app for links, text, and images), a resizable **Bandwidth Today** home-screen widget (with live **25%–100%** opacity slider in Settings), a high-priority **Quick-Add notification bar** (`+ Task` / `+ Note`), and automatic **1-tap in-app updates**.
- **Windows Floating Desktop Widget (`desktop/`)**: Frameless, transparent Electron widget (`?widget=1`) with opacity slider, always-on-top pin, System Tray menu, and global `Ctrl+Shift+Space` shortcut.
- **Material You Theme Studio**: Dynamic `@material/material-color-utilities` HCT palettes (8 curated presets + custom hex seed), Light/Dark/System modes, and Comfortable/Compact density.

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
