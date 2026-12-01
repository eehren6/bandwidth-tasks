# Bandwidth — Technical Context & Handoff

## Tech Stack & Setup

### Core Stack
- **Frontend:** React 19, TypeScript 5.8, Vite 6 (`vite-plugin-pwa`), Vitest 3, `date-fns` 4, `@material/material-color-utilities` 0.3
- **Backend / Sync:** Firebase 12 (Auth, Firestore, Storage, Hosting) on Spark (free) plan; optional Cloud Functions (`functions/`) and Google Apps Script bridge (`integrations/apps-script/`)
- **Android App:** Capacitor 8 (`@capacitor/android`, `@capacitor-firebase/authentication`), Gradle 8.14.3, AGP 8.13.0, `compileSdk 36`, Java 21
- **Windows Widget:** Electron (`desktop/`) loading `?widget=1`
- **Identifiers & Endpoints:**
  - Firebase Project: `bandwidth-tasks-app` (Web App `1:769721903842:web:c1ba81fd70e31d61d94cbb`; Android App `1:769721903842:android:a48af34f1c6ab4fed94cbb`, package `app.bandwidth.tasks`)
  - Live Web / PWA: `https://bandwidth-tasks-app.web.app` (Privacy Policy: `/privacy.html`)
  - GitHub Repo: `https://github.com/eehren6/bandwidth-tasks` (`main`)
  - Rolling Android APK: `https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk`

### Commands (Windows PowerShell)
PowerShell ExecutionPolicy blocks `.ps1` shims — always invoke `.cmd` binaries. PowerShell 5.1 does not support `&&` — chain with `; if ($LASTEXITCODE -eq 0) { ... }`.

```powershell
# Local dev (runs in offline Preview Mode if .env.local is absent)
npm.cmd install
npm.cmd run dev

# Verification & build
npm.cmd run typecheck
npm.cmd test
npm.cmd run build

# Sync web bundle into Android project
npx.cmd cap sync android

# Deploy web / PWA to Firebase Hosting
firebase.cmd deploy --only hosting

# Run Windows floating desktop widget
npm.cmd --prefix desktop install --allow-scripts=electron
npm.cmd --prefix desktop start
```

- **Local Tooling Paths (this Windows machine):**
  - Git (`MinGit`): `C:\Users\Owner\AppData\Local\Microsoft\WinGet\Packages\Git.MinGit_Microsoft.Winget.Source_8wekyb3d8bbwe\cmd\git.exe`
  - GitHub CLI: `& "C:\Program Files\GitHub CLI\gh.exe"` (logged in as `eehren6`)

---

## Architecture & Key Files

```
.
├── AGENTS.md                       # Persistent project/toolchain/architecture rules
├── README.md / FEATURES.md         # Public GitHub overview & detailed feature guide
├── firestore.rules / storage.rules # Firebase security rules
├── vite.config.ts                  # PWA config & vendor manualChunks (<500 kB)
├── public/privacy.html             # Privacy policy page for Google OAuth verification
├── src/
│   ├── main.tsx                    # Entrypoint (unregisters SW on native Android)
│   ├── App.tsx                     # Root routing, React.lazy views, Android Share-to-Task handler
│   ├── index.css                   # Material 3 styles, fixed-header 100dvh layout, :focus-visible
│   ├── config/terminology.ts       # Renameable "Bandwidth" metric label abstraction
│   ├── types/models.ts             # Core TypeScript data models
│   ├── data/
│   │   ├── store.tsx               # Main AppStoreProvider (auth, CRUD, Calendar sync, workspace)
│   │   ├── toastContext.tsx        # Isolated ToastContext (prevents app-tree re-renders)
│   │   ├── useFirestoreSubscriptions.ts # 11 household onSnapshot listeners (split for rules)
│   │   ├── useTaskAlertEffects.ts  # Live notification & >=90% celebration effects
│   │   ├── storeHelpers.ts         # Firestore sanitization (strip undefined), helpers
│   │   ├── ticktickStoreImport.ts  # Store-level TickTick CSV batch import
│   │   └── seedData.ts             # Offline Preview Mode seed data
│   ├── lib/
│   │   ├── bandwidth.ts            # Time × Complexity formula, isActionableTask, daily summary
│   │   ├── taskTransitions.ts      # Pure task state transitions (accept/decline/complete/undo)
│   │   ├── googleCalendar.ts       # Client-side OAuth + Calendar REST v3 2-way sync
│   │   ├── historyAnalytics.ts     # 7D / 30D / 90D KPIs, stacked chart & breakdowns
│   │   ├── naturalLanguage.ts      # Quick-Add parser (dates, times, %, complexity, @user, #tag)
│   │   ├── recurrence.ts           # Fixed Calendar & After Completion recurrence
│   │   ├── normalize.ts            # Incoming Firestore snapshot normalization
│   │   ├── androidBridge.ts        # JS <-> Capacitor native bridge (widget, share, updates, URLs)
│   │   ├── storage.ts              # Firebase Storage upload (3.5s timeout -> inline data URL fallback)
│   │   ├── updater.ts              # GitHub Releases APK update checker
│   │   ├── firebase.ts             # Firebase app initialization
│   │   └── *.test.ts               # 10 Vitest suites (41 tests)
│   └── components/                 # Views (Today, Upcoming, AllTasks, Notes, History, Settings, etc.),
│                                   # Editors (TaskEditorDialog, NoteEditorDialog), ModalDialog, ErrorBoundary
├── android/                        # Capacitor Android project
│   └── app/src/main/java/app/bandwidth/tasks/
│       ├── MainActivity.java       # Edge-to-edge insets, ACTION_SEND Share-to-Task capture
│       ├── BandwidthBridgePlugin.java # Native bridge (widget sync, share intake, hardened APK updater)
│       ├── BandwidthWidgetProvider.java # Resizable home-screen widget with opacity support
│       └── QuickAddNotificationHelper.java # High-priority pinned Quick-Add notification (v2 channel)
├── desktop/                        # Electron frameless transparent Windows widget
├── functions/src/index.ts          # Optional Cloud Functions (joinWorkspaceByCode, reminders, bridgeApi)
├── integrations/apps-script/       # Optional Apps Script Calendar + Gmail To-Task bridge
└── .github/workflows/build-android-apk.yml # CI debug APK build + rolling android-latest pre-release
```

---

## What's Built

- **Personal Daily Bandwidth:** Auto-calculates `Time × Complexity` (`0.75×`–`2.0×`, default `10%`) with manual overrides, dual-segment progress bar (Completed / Open / Calendar), weekday schedules, 1-tap Low-Energy Day, overload push-to-tomorrow, actual-% completion edit, renameable metric label, and checkbox confetti + `≥ 90%` twin-cannon celebration.
- **1–5 User Workspaces:** Invite-code joins, opt-in `shareTasksWithGroup`, strict owner-only private lists/tasks/notes, avatar-chip task/note assignment, 1-tap Accept/Decline with floating Undo, optional assigner Watcher, Declined Assignments card, and automatic Accept/Decline/Completion notifications.
- **Google Calendar 2-Way Sync (Spark-compatible):** In-app OAuth (`calendar.readonly`, `calendar.events` — Sensitive, not Restricted) for Web & Android, `sessionStorage` token cache, pulling `-30d..+14d` events and 2-way syncing `bandwidthTaskId` tasks.
- **7D / 30D / 90D History Analytics:** Top-bar History button, 4 KPI cards, interactive stacked Tasks + Calendar bar chart with tap-to-inspect details, and List/Complexity breakdowns.
- **Capture, Views & Notes:** Natural-language Quick Add with removable chips; Today (collapsed Completed section), 7-Day Forecast, All Open Tasks, Custom Lists, Tags, `Ctrl+K` Search, Help Guide; subtasks, reminders, Fixed/After-Completion recurrence, TickTick CSV import; Rich Notes with checklists, image attachments, custom fields, color tints, and Convert to Task.
- **Android & Windows Apps:** Native Android Share-to-Task (`ACTION_SEND` / `ACTION_SEND_MULTIPLE` for text/URLs/up to 4 compressed images), resizable home widget with 25%–100% opacity, high-priority Quick-Add notification, 1-tap self-updater, and Windows floating Electron widget.

---

## Conventions & Gotchas

- **Personal-Only Bandwidth:** Never expose one user's Bandwidth to another workspace member. Always read the metric name via `src/config/terminology.ts`.
- **State & Purity:** Keep pure task transitions in `src/lib/taskTransitions.ts` (never let `reassignedToOther` heuristics clobber explicit `patch.assignmentStatus` or Undo patches). Filter actionable tasks via `isActionableTask()` (`src/lib/bandwidth.ts`). Never call `syncDoc` or `pushToast` inside `setSnapshot` updaters; read `snapshotRef.current` outside. Keep `ToastContext` separate from memoized `AppStoreContext`.
- **Firestore & Rules:** Always strip `undefined` before `setDoc`/`updateDoc`. Keep `onSnapshot` queries statically provable by `firestore.rules` (split shared/owner/assignee queries and merge by ID). Track `subscribedHouseholdId` so `users/{uid}` edits don't tear down the 11 household listeners. Gate live alerts/confetti on `tasksHydrated`. Never initialize live Firebase mode with demo seed accounts on refresh.
- **Spark-Plan Storage:** Always wrap Firebase Storage uploads in a short timeout (~3.5s) before falling back to compressed inline data URLs (unprovisioned Spark buckets otherwise hang UI uploads). Defer attachment deletions until **Save** and clean up unsaved uploads on **Cancel**.
- **Security Rules & Cloud Functions:** `households` readable only by `memberUids`; workspace joins via exact `get` on `/invites/{code}` (`allow list: if false`); `dailyOverrides`/`calendarEvents` split into `read, delete` vs `create` vs `update`; `householdId`/`ownerId` immutable on `update`. In `functions/src/index.ts`: transactional joins, dead FCM token pruning, `bridgeApi` `cors: false` + header-only `crypto.timingSafeEqual` + `getUserByEmail()` + `householdId` check + `<= 450`-op batches.
- **Native Android Constraints:**
  - **Auth:** Never use Firebase Web `signInWithPopup`/`signInWithRedirect` in Capacitor WebView — always use `@capacitor-firebase/authentication` + `signInWithCredential` (`isNativeAndroid()`), backed by CI secrets `ANDROID_GOOGLE_SERVICES_JSON_B64` and `ANDROID_DEBUG_KEYSTORE_B64`.
  - **No Service Worker on Android:** Keep `isNativeAndroid()` SW unregister + cache wipe in `src/main.tsx`.
  - **Insets & Keyboard:** Pad `android.R.id.content` with `systemBars() | displayCutout()` only — **do not** include `ime()` (causes blank space above keyboard). Skip auto-focusing inputs on `(pointer: coarse)` touch devices in `ModalDialog`, `TaskEditorDialog`, and `NoteEditorDialog`.
  - **Notification Channel:** Android 8+ channel importance is immutable; changing importance requires bumping `CHANNEL_ID` (`bandwidth_quick_add_channel_v2`) and deleting the old channel.
  - **External Links & Security:** Open external URLs via `openExternalUrl()` (`Intent.ACTION_VIEW`), keep `android:allowBackup="false"`, and preserve redirect host allowlisting, size cap, `AtomicBoolean` lock, and APK package verification in `BandwidthBridgePlugin.java`.
- **Accessibility & Bundle:** Wrap all modals/lightboxes in `<ModalDialog>` / `<ImageLightbox>`, provide `aria-label` on `.icon-btn` and `role="switch"`/`role="checkbox"` + `Enter`/`Space` handlers on interactive cards, lazy-load secondary views/dialogs in `src/App.tsx`, and keep Vite chunks under 500 kB.
- **Testing Scope:** Browser Preview Mode validates UI/layout/client logic only; before releasing an APK, verify native-only paths (`google-services.json`, signing keystore, native Google Sign-In, `BandwidthBridge` registration).
