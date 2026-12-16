# Bandwidth — Technical Context & Handoff

## Tech Stack & Setup

### Core Stack
- **Frontend:** React 19, TypeScript 5.8, Vite 6 (`vite-plugin-pwa`), Vitest 3, `date-fns` 4, `@material/material-color-utilities` 0.3
- **Backend / Sync:** Firebase 12 (Auth, Firestore, Storage, Hosting, Cloud Functions) on the **Blaze** plan (`bandwidth-tasks-app.firebasestorage.app`), plus optional Google Apps Script Gmail `To-Task` bridge (`integrations/apps-script/`)
- **Android App:** Capacitor 8 (`@capacitor/android`, `@capacitor-firebase/authentication`), Gradle 8.14.3, AGP 8.13.0, `compileSdk 36`, Java 21
- **Windows Widget:** Electron (`desktop/`) loading `?widget=1`
- **Identifiers & Endpoints:**
  - Firebase Project: `bandwidth-tasks-app` (Web App `1:769721903842:web:c1ba81fd70e31d61d94cbb`; Android App `1:769721903842:android:a48af34f1c6ab4fed94cbb`, package `app.bandwidth.tasks`)
  - Live Web / PWA: `https://bandwidth-tasks-app.web.app` (Privacy Policy: `/privacy.html`, Terms: `/terms.html`)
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
├── public/privacy.html & terms.html # Privacy policy & Terms of Service pages
├── src/
│   ├── main.tsx                    # Entrypoint (unregisters SW on native Android)
│   ├── App.tsx                     # Root routing, React.lazy views, Android Share/Voice intake
│   ├── index.css                   # Material 3 styles, fixed-header 100dvh layout, :focus-visible
│   ├── config/terminology.ts       # Renameable "Bandwidth" metric label abstraction
│   ├── types/models.ts             # Core TypeScript data models (incl. NoteList, TaskListDefaults)
│   ├── data/
│   │   ├── store.tsx               # AppStoreProvider coordinator (AppStateContext + AppActionsContext)
│   │   ├── firestoreRepo.ts        # Promise<boolean> Firestore writes + Sentry error reporting
│   │   ├── useAuthWorkspaceActions.ts / useTaskActions.ts / useNoteListTagActions.ts / useCalendarProfileActions.ts
│   │   ├── toastContext.tsx        # Isolated ToastContext (prevents app-tree re-renders)
│   │   ├── useFirestoreSubscriptions.ts # 15 Firestore onSnapshot listeners (3 user + 12 household, split for rules)
│   │   ├── useTaskAlertEffects.ts  # Live notification & >=90% celebration effects
│   │   ├── storeHelpers.ts         # Firestore sanitization (strip undefined), diffing helpers
│   │   ├── ticktickStoreImport.ts  # Store-level universal CSV batch import
│   │   └── seedData.ts             # Offline Preview Mode seed data
│   ├── lib/
│   │   ├── bandwidth.ts            # Time × Complexity formula, isActionableTask, daily summary
│   │   ├── taskTransitions.ts      # Pure task state transitions (accept/decline/complete/undo)
│   │   ├── googleCalendar.ts       # Calendar mapping helpers & legacy token cleanup
│   │   ├── historyAnalytics.ts     # 7D / 30D / 90D KPIs, stacked chart & breakdowns
│   │   ├── naturalLanguage.ts      # Quick-Add parser (dates, times, someday, priority, %, complexity, @user, #tag)
│   │   ├── recurrence.ts           # Fixed Calendar & After Completion recurrence + auto-archive rollover
│   │   ├── normalize.ts            # Incoming Firestore snapshot normalization
│   │   ├── listDefaults.ts         # Per-list default task settings helper
│   │   ├── dataExport.ts           # Full workspace CSV export
│   │   ├── androidBridge.ts        # JS <-> Capacitor native bridge (widgets, share, voice, updates, URLs)
│   │   ├── storage.ts              # Firebase Storage uploads (10 MB files via Uint8Array + image fallback)
│   │   ├── monitoring.ts           # Opt-in Sentry error tracking with PII scrubbing
│   │   ├── updater.ts              # GitHub Releases APK update checker
│   │   ├── firebase.ts             # Firebase app initialization
│   │   └── *.test.ts               # 20 Vitest suites in src/lib (+ storeHelpers.test.ts in src/data = 21 suites, 118 tests)
│   └── components/                 # Views (Today, Upcoming, AllTasks, Someday, Notes, History, Settings, etc.),
│                                   # Editors (TaskEditorDialog, NoteEditorDialog), ModalDialog, ErrorBoundary
├── android/                        # Capacitor Android project
│   └── app/src/main/java/app/bandwidth/tasks/
│       ├── MainActivity.java       # Edge-to-edge insets, ACTION_SEND Share intake
│       ├── BandwidthBridgePlugin.java # Native bridge (widgets, share, voice, briefing, hardened APK updater)
│       ├── BandwidthWidgetProvider.java # Resizable main widget (Today or chosen List + opacity)
│       ├── NoteWidgetProvider.java / NoteWidgetConfigureActivity.java # Individual Note widget
│       ├── QuickAddNotificationHelper.java # High-priority pinned Quick-Add notification (v2 channel)
│       ├── MorningBriefingHelper.java / MorningBriefingReceiver.java # Scheduled daily briefing alarm
│       └── VoiceCaptureActivity.java # Toggleable "Bandwidth Voice" launcher & voice capture
├── desktop/                        # Electron frameless transparent Windows widget
├── functions/src/                  # Blaze Cloud Functions (index, calendarSync/OAuth/Mapping, recurringTasks, briefingEmail)
├── functions/test/                 # 35 Node unit tests for Cloud Functions
├── tests/firestore.rules.test.mjs  # Firestore Security Rules emulator test suite
├── e2e/bandwidth.spec.ts           # Playwright E2E suite (Desktop Chrome + Mobile Pixel 7)
├── integrations/apps-script/       # Optional Apps Script Gmail To-Task bridge
└── .github/workflows/build-android-apk.yml # Blocking quality-checks + CI APK build & rolling android-latest release
```

---

## What's Built

- **Personal Daily Bandwidth:** Auto-calculates `Time × Complexity` (`0.75×`–`2.0×`, default `10%`) with manual overrides, dual-segment progress bar (Completed / Open / Calendar), weekday schedules, 1-tap Low-Energy Day, overload push-to-tomorrow, actual-% completion edit, renameable metric label, and checkbox confetti + `≥ 90%` twin-cannon celebration.
- **1–5 User Workspaces:** Invite-code joins, opt-in `shareTasksWithGroup`, strict owner-only private lists/tasks/notes, avatar-chip task/note assignment, 1-tap Accept/Decline with floating Undo, optional assigner Watcher, Declined Assignments card, and automatic Accept/Decline/Completion notifications.
- **Calendar Sync (Blaze Cloud Functions):** Server-only Google Calendar 2-way sync (permanent offline OAuth in `calendarSecrets`, 15-min background sync, auto or per-task push with `✓` on completion, multi-calendar picker, clickable events) plus Apple Calendar / `.ics` (`webcal://`) feed subscriptions.
- **7D / 30D / 90D History Analytics:** Top-bar History button, 4 KPI cards, interactive stacked Tasks + Calendar bar chart with tap-to-inspect details, and List/Complexity breakdowns.
- **Capture, Views & Notes:** Natural-language Quick Add with removable chips; Today (collapsed Completed section, optional drag-and-drop Manual Sort), 7-Day Forecast, All Open Tasks, Someday, Favorite Lists with per-list defaults, collapsible Group-by-List, 4-level Priority, Swipe-to-Archive/Delete, Tags, `Ctrl+K` Search, single-screen Settings with jump navigation, Help Guide; Daily Morning Briefing (in-app, Android alarm, Gmail SMTP email); subtasks, reminders, Fixed/After-Completion recurrence (with series scope & auto-archive), CSV Export + Universal CSV Import; Rich Notes with dedicated Note Lists, bulk-paste checklists, 10 MB file attachments, custom fields, color tints, and Convert to Task; in-app Account & Data Deletion.
- **Android & Windows Apps:** Native Android Share In & Share Out, resizable Bandwidth home widget (Today or any List, 25%–100% opacity) + compact Individual Note widget, high-priority Quick-Add notification, toggleable Bandwidth Voice launcher, 1-tap self-updater, and Windows floating Electron widget.

---

## Conventions & Gotchas

- **Personal-Only Bandwidth:** Never expose one user's Bandwidth to another workspace member. Always read the metric name via `src/config/terminology.ts`.
- **State & Purity:** Keep pure task transitions in `src/lib/taskTransitions.ts` (never let `reassignedToOther` heuristics clobber explicit `patch.assignmentStatus` or Undo patches). Filter actionable tasks via `isActionableTask()` (`src/lib/bandwidth.ts`). Never call `syncDoc` or `pushToast` inside `setSnapshot` updaters; read `snapshotRef.current` outside. Keep `ToastContext` separate from memoized `AppStoreContext`.
- **Firestore & Rules:** Always strip `undefined` before `setDoc`/`updateDoc`. Keep `onSnapshot` queries statically provable by `firestore.rules` (split shared/owner/assignee queries and merge by ID). Track `subscribedHouseholdId` so `users/{uid}` edits don't tear down the 12 household listeners. Gate live alerts/confetti on `tasksHydrated`. Never initialize live Firebase mode with demo seed accounts on refresh.
- **Firebase Storage Uploads:** Read `file.arrayBuffer()` → `Uint8Array` before `uploadBytes` (reliable on Android WebView `content://` files), enforce timeouts, fall back to compressed inline data URLs for images if Storage is unreachable, defer attachment deletions until **Save** (reference-counted), and clean up unsaved uploads on **Cancel**.
- **Security Rules & Cloud Functions:** `households` readable only by `memberUids`; all workspace joins go exclusively through the rate-limited `joinWorkspaceByCode` Cloud Function callable (`/invites/{code}` is `create`-only, `allow list: if false`, and `allow get` for existing workspace members only); `dailyOverrides`/`calendarEvents` split into `read, delete` vs `create` vs `update`; `householdId`/`ownerId` immutable on `update`. In `functions/src/index.ts`: transactional joins, dead FCM token pruning, `bridgeApi` `cors: false` + header-only `crypto.timingSafeEqual` + `getUserByEmail()` + `householdId` check + `<= 450`-op batches.
- **Native Android Constraints:**
  - **Auth:** Never use Firebase Web `signInWithPopup`/`signInWithRedirect` in Capacitor WebView — always use `@capacitor-firebase/authentication` + `signInWithCredential` (`isNativeAndroid()`), backed by CI secrets `ANDROID_GOOGLE_SERVICES_JSON_B64` and `ANDROID_DEBUG_KEYSTORE_B64`.
  - **No Service Worker on Android:** Keep `isNativeAndroid()` SW unregister + cache wipe in `src/main.tsx`.
  - **Insets & Keyboard:** Pad `android.R.id.content` with `systemBars() | displayCutout()` only — **do not** include `ime()` (causes blank space above keyboard). Skip auto-focusing inputs on `(pointer: coarse)` touch devices in `ModalDialog`, `TaskEditorDialog`, and `NoteEditorDialog`.
  - **Notification Channel:** Android 8+ channel importance is immutable; changing importance requires bumping `CHANNEL_ID` (`bandwidth_quick_add_channel_v2`) and deleting the old channel.
  - **External Links & Security:** Open external URLs via `openExternalUrl()` (`Intent.ACTION_VIEW`), keep `android:allowBackup="false"`, and preserve redirect host allowlisting, size cap, `AtomicBoolean` lock, and APK package verification in `BandwidthBridgePlugin.java`.
- **Accessibility & Bundle:** Wrap all modals/lightboxes in `<ModalDialog>` / `<ImageLightbox>`, provide `aria-label` on `.icon-btn` and `role="switch"`/`role="checkbox"` + `Enter`/`Space` handlers on interactive cards, lazy-load secondary views/dialogs in `src/App.tsx`, and keep Vite chunks under 500 kB.
- **Testing Scope:** Browser Preview Mode validates UI/layout/client logic only; before releasing an APK, verify native-only paths (`google-services.json`, signing keystore, native Google Sign-In, `BandwidthBridge` registration).
