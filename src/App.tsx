import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ActiveNavView, ComplexityLevel, Note, NoteAttachment, Task, TaskPriority } from './types/models';
import { AppStoreProvider, useAppStore } from './data/store';
import { AppShell } from './components/AppShell';
import { TodayView } from './components/TodayView';
import { LoginScreen } from './components/LoginScreen';
import { CelebrationBanner } from './components/CelebrationBanner';
import { UpdateAvailableBanner } from './components/UpdateAvailableBanner';
import { fireGoalConfetti } from './lib/confetti';
import { AvailableUpdate, checkForAndroidUpdate } from './lib/updater';
import { getTodayString } from './lib/dateUtils';
import { computeDailyBandwidthSummary, getEffectiveTaskBandwidth } from './lib/bandwidth';
import {
  buildMorningBriefing,
  shouldShowMorningBriefingToday,
} from './lib/morningBriefing';
import { migrateLegacyPushSubscription, showLocalBrowserNotification } from './lib/notifications';
import { arrayRemove, arrayUnion, doc, setDoc, updateDoc } from 'firebase/firestore';
import { getFirebaseDb } from './lib/firebase';
import { setMonitoringUser } from './lib/monitoring';
import {
  AndroidSharePayload,
  AndroidVoicePayload,
  completeAndroidVoiceAutoSave,
  consumeAndroidQuickAction,
  consumeAndroidSharePayload,
  consumeAndroidVoicePayload,
  isNativeAndroid,
  listenAndroidQuickActions,
  listenAndroidSharePayloads,
  listenAndroidVoicePayloads,
  parseSharedContentToPrefill,
  syncAndroidMorningBriefing,
  syncAndroidWidget,
} from './lib/androidBridge';
import { parseNaturalTaskInput } from './lib/naturalLanguage';
import { interpretVoiceTranscript } from './lib/voiceTask';

const AllTasksView = lazy(() =>
  import('./components/AllTasksView').then((m) => ({ default: m.AllTasksView }))
);
const UpcomingView = lazy(() =>
  import('./components/UpcomingView').then((m) => ({ default: m.UpcomingView }))
);
const SomedayView = lazy(() =>
  import('./components/SomedayView').then((m) => ({ default: m.SomedayView }))
);
const NotesView = lazy(() =>
  import('./components/NotesView').then((m) => ({ default: m.NotesView }))
);
const HistoryView = lazy(() =>
  import('./components/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const HelpGuideView = lazy(() =>
  import('./components/HelpGuideView').then((m) => ({ default: m.HelpGuideView }))
);
const WidgetModeView = lazy(() =>
  import('./components/WidgetModeView').then((m) => ({ default: m.WidgetModeView }))
);
const ListView = lazy(() =>
  import('./components/ListView').then((m) => ({ default: m.ListView }))
);
const TagsView = lazy(() =>
  import('./components/TagsView').then((m) => ({ default: m.TagsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const TaskEditorDialog = lazy(() =>
  import('./components/TaskEditorDialog').then((m) => ({ default: m.TaskEditorDialog }))
);
const NoteEditorDialog = lazy(() =>
  import('./components/NoteEditorDialog').then((m) => ({ default: m.NoteEditorDialog }))
);
const GlobalSearchModal = lazy(() =>
  import('./components/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal }))
);
const MorningBriefingDialog = lazy(() =>
  import('./components/MorningBriefingDialog').then((m) => ({ default: m.MorningBriefingDialog }))
);
const ShareIntakeDialog = lazy(() =>
  import('./components/ShareIntakeDialog').then((m) => ({ default: m.ShareIntakeDialog }))
);

interface EditorState {
  open: boolean;
  sessionKey?: number;
  existingTask?: Task | null;
  prefill?: {
    title?: string;
    notes?: string;
    attachments?: NoteAttachment[];
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    priority?: TaskPriority;
    assigneeId?: string;
    assigneeIds?: string[];
    listId?: string;
    scheduledDate?: string | null;
    scheduledTime?: string | null;
    tagIds?: string[];
    bandwidthOverridePct?: number | null;
    isSomeday?: boolean;
  };
}

const WorkspaceApp: React.FC = () => {
  const {
    mode,
    allMembers,
    tags,
    visibleLists,
    visibleTasks,
    visibleNotes,
    calendarEvents,
    dailyOverrides,
    currentUser,
    authLoading,
    tasksHydrated,
    needsLogin,
    createTask,
    pushToast,
  } = useAppStore();
  const [activeView, setActiveView] = useState<ActiveNavView>({ type: 'today' });

  useEffect(() => {
    setMonitoringUser(currentUser?.uid ?? null);
  }, [currentUser?.uid]);
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [quickEditNote, setQuickEditNote] = useState<Note | null>(null);
  const [quickCreateNoteOpen, setQuickCreateNoteOpen] = useState(false);
  const [pendingOpenNoteId, setPendingOpenNoteId] = useState<string | null>(null);
  const [pendingOpenListId, setPendingOpenListId] = useState<string | null>(null);
  const [notePrefill, setNotePrefill] = useState<{
    sessionKey: number;
    title?: string;
    content?: string;
    attachments?: NoteAttachment[];
  } | null>(null);
  const [pendingShare, setPendingShare] = useState<{
    title: string;
    notes: string;
    attachments: NoteAttachment[];
  } | null>(null);
  const [pendingVoice, setPendingVoice] = useState<AndroidVoicePayload | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [morningBriefingOpen, setMorningBriefingOpen] = useState(false);
  const [celebration, setCelebration] = useState<{ title: string; subtitle: string } | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null);
  const dismissedUpdateShaRef = useRef<string | null>(null);
  const prevTodayProgressRef = useRef<{
    initialized: boolean;
    uid: string;
    usedPct: number;
    capacityPct: number;
    completedCount: number;
  }>({ initialized: false, uid: '', usedPct: 0, capacityPct: 100, completedCount: 0 });

  // Global Ctrl+K / Cmd+K shortcut for instant search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Android PWA Web Share Target handler (/share?title=...&text=...&url=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedTitle = params.get('title') || '';
    const sharedText = params.get('text') || '';
    const sharedUrl = params.get('url') || '';
    if (sharedTitle || sharedText || sharedUrl) {
      const parsed = parseSharedContentToPrefill({
        title: sharedTitle,
        text: sharedText,
        url: sharedUrl,
      });
      setPendingShare(parsed);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Native Android Widget + Hanging Quick-Add Notification + Android Share Sheet integration
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const handleAction = (action: string) => {
      if (action === 'new_task') {
        setEditor((prev) => ({
          open: true,
          sessionKey: (prev.sessionKey || 0) + 1,
          existingTask: null,
          prefill: { scheduledDate: getTodayString() },
        }));
      } else if (action.startsWith('new_task_list:')) {
        const targetListId = action.slice('new_task_list:'.length).trim();
        setEditor((prev) => ({
          open: true,
          sessionKey: (prev.sessionKey || 0) + 1,
          existingTask: null,
          prefill: {
            scheduledDate: getTodayString(),
            ...(targetListId ? { listId: targetListId } : {}),
          },
        }));
      } else if (action === 'open_today') {
        setActiveView({ type: 'today' });
      } else if (action.startsWith('open_list:')) {
        const targetListId = action.slice('open_list:'.length).trim();
        if (targetListId) {
          setPendingOpenListId(targetListId);
        } else {
          setActiveView({ type: 'today' });
        }
      } else if (action === 'new_note') {
        setActiveView({ type: 'notes' });
        setQuickCreateNoteOpen(true);
      } else if (action.startsWith('open_note:')) {
        const targetNoteId = action.slice('open_note:'.length).trim();
        setActiveView({ type: 'notes' });
        if (targetNoteId) {
          setPendingOpenNoteId(targetNoteId);
        } else {
          setQuickCreateNoteOpen(true);
        }
      } else if (action === 'morning_briefing') {
        setActiveView({ type: 'today' });
        setMorningBriefingOpen(true);
      }
    };
    const handleShare = (payload: AndroidSharePayload) => {
      const parsed = parseSharedContentToPrefill({
        title: payload.title,
        text: payload.text,
        images: payload.images,
      });
      setPendingShare(parsed);
    };

    consumeAndroidQuickAction().then((pending) => {
      if (pending) handleAction(pending);
    });
    consumeAndroidSharePayload().then((pendingShare) => {
      if (pendingShare) handleShare(pendingShare);
    });
    consumeAndroidVoicePayload().then((voicePayload) => {
      if (voicePayload) setPendingVoice(voicePayload);
    });

    let cancelled = false;
    let cleanupQuick: (() => void) | null = null;
    let cleanupShare: (() => void) | null = null;
    let cleanupVoice: (() => void) | null = null;
    listenAndroidQuickActions(handleAction).then((unsub) => {
      if (cancelled) {
        unsub?.();
      } else {
        cleanupQuick = unsub;
      }
    });
    listenAndroidSharePayloads(handleShare).then((unsub) => {
      if (cancelled) {
        unsub?.();
      } else {
        cleanupShare = unsub;
      }
    });
    listenAndroidVoicePayloads((voicePayload) => {
      setPendingVoice(voicePayload);
    }).then((unsub) => {
      if (cancelled) {
        unsub?.();
      } else {
        cleanupVoice = unsub;
      }
    });
    return () => {
      cancelled = true;
      if (cleanupQuick) cleanupQuick();
      if (cleanupShare) cleanupShare();
      if (cleanupVoice) cleanupVoice();
    };
  }, []);

  // Process spoken task transcripts from Android "Bandwidth Voice" launcher / shortcut
  useEffect(() => {
    if (!pendingVoice) return;
    if (needsLogin) {
      setPendingVoice(null);
      return;
    }
    if (authLoading || !tasksHydrated) return;
    const payload = pendingVoice;
    setPendingVoice(null);

    const decision = interpretVoiceTranscript(payload.transcript, payload.saveMode);
    if (!decision.cleanedText) {
      pushToast('No task text heard — try speaking your task again');
      return;
    }

    const parsed = parseNaturalTaskInput(decision.cleanedText, {
      todayStr: getTodayString(),
      members: allMembers,
      tags,
    });
    const title = parsed.cleanTitle || decision.cleanedText;
    const isSomeday = parsed.scheduledDate !== null ? false : parsed.isSomeday;
    const scheduledDate = isSomeday ? null : parsed.scheduledDate ?? getTodayString();
    const scheduledTime = isSomeday ? null : parsed.scheduledTime;
    const assigneeId = parsed.assigneeId ?? currentUser.uid;

    if (decision.shouldAutoSave) {
      createTask({
        title,
        durationMinutes: parsed.durationMinutes,
        complexity: parsed.complexity,
        priority: parsed.priority ?? 'none',
        bandwidthOverridePct: parsed.bandwidthOverridePct,
        assigneeId,
        scheduledDate,
        scheduledTime,
        isSomeday,
        tagIds: parsed.tagIds,
      });
      const suffix = parsed.durationMinutes ? ` (${parsed.durationMinutes}m)` : '';
      const confirmMsg = `Saved: "${title}"${suffix}`;
      pushToast(confirmMsg);
      completeAndroidVoiceAutoSave(confirmMsg, payload.launchedExternally);
    } else {
      setEditor((prev) => ({
        open: true,
        sessionKey: (prev.sessionKey || 0) + 1,
        existingTask: null,
        prefill: {
          title,
          durationMinutes: parsed.durationMinutes,
          complexity: parsed.complexity,
          priority: parsed.priority ?? 'none',
          bandwidthOverridePct: parsed.bandwidthOverridePct,
          assigneeId,
          scheduledDate,
          scheduledTime,
          isSomeday,
          tagIds: parsed.tagIds,
        },
      }));
    }
  }, [
    pendingVoice,
    authLoading,
    needsLogin,
    tasksHydrated,
    allMembers,
    tags,
    currentUser.uid,
    createTask,
    pushToast,
  ]);

  // Open a specific note when launched from an Android Individual Note home-screen widget
  useEffect(() => {
    if (!pendingOpenNoteId || authLoading || needsLogin || !tasksHydrated) return;
    const found = visibleNotes.find((n) => n.id === pendingOpenNoteId);
    if (found) {
      setActiveView({ type: 'notes' });
      setQuickEditNote(found);
      setQuickCreateNoteOpen(false);
      setPendingOpenNoteId(null);
    } else {
      // Note may have been deleted; open new note composer so user isn't stuck
      setActiveView({ type: 'notes' });
      setQuickEditNote(null);
      setQuickCreateNoteOpen(true);
      setPendingOpenNoteId(null);
    }
  }, [pendingOpenNoteId, visibleNotes, authLoading, needsLogin, tasksHydrated]);

  // Open a specific list when launched from the Android main widget configured for a list
  useEffect(() => {
    if (!pendingOpenListId || authLoading || needsLogin || !tasksHydrated) return;
    const found = visibleLists.find((l) => l.id === pendingOpenListId);
    if (found) {
      setActiveView({ type: 'list', listId: found.id });
    } else {
      setActiveView({ type: 'today' });
    }
    setPendingOpenListId(null);
  }, [pendingOpenListId, visibleLists, authLoading, needsLogin, tasksHydrated]);

  // Keep native Android home-screen widgets in sync with Today's tasks (or chosen list), Bandwidth & Notes
  useEffect(() => {
    if (!isNativeAndroid() || authLoading || needsLogin) return;
    const today = getTodayString();
    const configuredWidgetListId = currentUser.dashboard.widgetListId || null;
    const widgetList = configuredWidgetListId
      ? visibleLists.find((l) => l.id === configuredWidgetListId) || null
      : null;

    const widgetTasks = widgetList
      ? visibleTasks
          .filter(
            (t) =>
              t.listId === widgetList.id &&
              t.status === 'todo' &&
              !t.archived &&
              !t.isSomeday &&
              t.assignmentStatus !== 'pending' &&
              t.assignmentStatus !== 'declined'
          )
          .sort((a, b) => (a.scheduledDate || '9999-99-99').localeCompare(b.scheduledDate || '9999-99-99'))
      : visibleTasks
          .filter(
            (t) =>
              t.assigneeId === currentUser.uid &&
              t.scheduledDate === today &&
              !t.archived &&
              t.assignmentStatus !== 'pending' &&
              t.assignmentStatus !== 'declined'
          )
          .sort((a, b) => (a.status === b.status ? 0 : a.status === 'todo' ? -1 : 1));

    const myOverride = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === today);
    const summary = computeDailyBandwidthSummary({
      date: today,
      uid: currentUser.uid,
      tasks: visibleTasks,
      calendarEvents,
      settings: currentUser.bandwidth,
      override: myOverride,
    });

    const isDark =
      currentUser.theme.mode === 'dark' ||
      (currentUser.theme.mode === 'system' &&
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);

    const sortedNotesForWidget = [...visibleNotes]
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      })
      .map((n) => ({
        id: n.id,
        title: n.title || 'Untitled Note',
        color: n.color ?? null,
      }));

    const metricLabel = currentUser.bandwidth.metricName || 'Bandwidth';
    syncAndroidWidget({
      metricLabel,
      widgetTitle: widgetList ? `${widgetList.name} · ${metricLabel}` : `Today · ${metricLabel}`,
      widgetListId: widgetList ? widgetList.id : '',
      usedPercent: summary.totalExpectedPct,
      capacityPercent: summary.capacityPct,
      darkMode: isDark,
      tasks: widgetTasks.slice(0, 5).map((t) => ({
        title: t.title,
        bandwidth: getEffectiveTaskBandwidth(t, currentUser.bandwidth),
        completed: t.status === 'done',
      })),
      notes: sortedNotesForWidget,
    });

    const mb = currentUser.morningBriefing;
    const mbEnabled = (mb?.mode ?? 'in_app_banner') === 'in_app_banner' || mb?.mode === 'both';
    const briefing = buildMorningBriefing({
      uid: currentUser.uid,
      todayStr: today,
      tasks: visibleTasks,
      calendarEvents,
      overrides: dailyOverrides,
      bandwidthSettings: currentUser.bandwidth,
    });
    let shouldRequestPermission = false;
    if (mbEnabled) {
      const permKey = `bw_briefing_perm_asked_${currentUser.uid}`;
      try {
        if (!localStorage.getItem(permKey)) {
          shouldRequestPermission = true;
          localStorage.setItem(permKey, '1');
        }
      } catch {
        // Ignore storage errors
      }
    }
    void syncAndroidMorningBriefing({
      enabled: mbEnabled,
      time: mb?.time || '09:00',
      title: briefing.headlineTitle,
      body: briefing.headlineBody,
      requestPermission: shouldRequestPermission,
    });
  }, [visibleTasks, visibleLists, visibleNotes, calendarEvents, dailyOverrides, currentUser, authLoading, needsLogin]);

  // N9: One-time silent migration for existing web push users to the dedicated FCM SW scope
  useEffect(() => {
    if (authLoading || needsLogin || mode !== 'firebase' || isNativeAndroid()) return;
    if (!currentUser.notificationsEnabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const migrationKey = `bw_fcm_scope_v2_${currentUser.uid}`;
    try {
      if (localStorage.getItem(migrationKey)) return;
    } catch {
      return;
    }

    let cancelled = false;
    void (async () => {
      const { newToken, oldToken } = await migrateLegacyPushSubscription();
      if (cancelled) return;
      const db = getFirebaseDb();
      if (db && newToken) {
        await setDoc(
          doc(db, 'users', currentUser.uid),
          { fcmTokens: arrayUnion(newToken) },
          { merge: true }
        ).catch(() => undefined);
        if (oldToken && oldToken !== newToken) {
          await updateDoc(doc(db, 'users', currentUser.uid), {
            fcmTokens: arrayRemove(oldToken),
          }).catch(() => undefined);
        }
        try {
          localStorage.setItem(migrationKey, '1');
        } catch {
          // Ignore storage errors
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, needsLogin, mode, currentUser.uid, currentUser.notificationsEnabled]);

  // Trigger in-app Morning Briefing once per day after configured local time
  useEffect(() => {
    if (authLoading || needsLogin || !tasksHydrated) return;
    const seenKey = `bandwidth_briefing_seen_${currentUser.uid}`;
    let lastSeen: string | null;
    try {
      lastSeen = localStorage.getItem(seenKey);
    } catch {
      lastSeen = null;
    }
    const now = new Date();
    if (!shouldShowMorningBriefingToday(currentUser.morningBriefing, now, lastSeen)) return;

    const today = getTodayString();
    try {
      localStorage.setItem(seenKey, today);
    } catch {
      // Ignore storage errors
    }
    setMorningBriefingOpen(true);

    if (!isNativeAndroid()) {
      const briefing = buildMorningBriefing({
        uid: currentUser.uid,
        todayStr: today,
        tasks: visibleTasks,
        calendarEvents,
        overrides: dailyOverrides,
        bandwidthSettings: currentUser.bandwidth,
      });
      showLocalBrowserNotification(briefing.headlineTitle, briefing.headlineBody);
    }
  }, [
    authLoading,
    needsLogin,
    tasksHydrated,
    currentUser,
    visibleTasks,
    calendarEvents,
    dailyOverrides,
  ]);

  // Celebrate when completed Bandwidth crosses >= 90% of today's daily capacity
  useEffect(() => {
    if (authLoading || needsLogin || !tasksHydrated) {
      prevTodayProgressRef.current.initialized = false;
      return;
    }
    const today = getTodayString();
    const myOverride = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === today);
    const summary = computeDailyBandwidthSummary({
      date: today,
      uid: currentUser.uid,
      tasks: visibleTasks,
      calendarEvents,
      settings: currentUser.bandwidth,
      override: myOverride,
    });

    const prev = prevTodayProgressRef.current;
    if (!prev.initialized || prev.uid !== currentUser.uid) {
      prevTodayProgressRef.current = {
        initialized: true,
        uid: currentUser.uid,
        usedPct: summary.usedPct,
        capacityPct: summary.capacityPct,
        completedCount: summary.completedCount,
      };
      return;
    }

    const metricName = currentUser.bandwidth.metricName || 'Bandwidth';
    const prevRatio = prev.capacityPct > 0 ? prev.usedPct / prev.capacityPct : 0;
    const currRatio = summary.capacityPct > 0 ? summary.usedPct / summary.capacityPct : 0;
    const justPassed90 =
      currRatio >= 0.9 &&
      prevRatio < 0.9 &&
      summary.completedCount > prev.completedCount;

    if (justPassed90) {
      fireGoalConfetti();
      setCelebration({
        title:
          currRatio >= 1
            ? `Daily ${metricName} Complete!`
            : `Almost Full ${metricName} Done!`,
        subtitle: `Great job — you've completed ${summary.usedPct}% of your ${summary.capacityPct}% goal today!`,
      });
    }

    prevTodayProgressRef.current = {
      initialized: true,
      uid: currentUser.uid,
      usedPct: summary.usedPct,
      capacityPct: summary.capacityPct,
      completedCount: summary.completedCount,
    };
  }, [visibleTasks, calendarEvents, dailyOverrides, currentUser, authLoading, tasksHydrated, needsLogin]);

  // Listen for newer Android APK releases (on startup + foreground) and Web PWA updates
  useEffect(() => {
    let cancelled = false;
    const runCheck = async () => {
      if (isNativeAndroid()) {
        const update = await checkForAndroidUpdate();
        if (!cancelled && update && update.commitSha !== dismissedUpdateShaRef.current) {
          setAvailableUpdate(update);
        }
      }
    };
    runCheck();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Web PWA service worker update listener
    let swCleanup: (() => void) | null = null;
    if (!isNativeAndroid() && 'serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg || cancelled) return;
        const notifyWebUpdate = () => {
          if (!cancelled) {
            setAvailableUpdate({
              platform: 'web',
              commitSha: '',
              summary: 'A fresh version of Bandwidth is ready to load.',
              downloadUrl: '',
              changelogUrl: 'https://github.com/eehren6/bandwidth-tasks/commits/main',
            });
          }
        };
        if (reg.waiting) notifyWebUpdate();
        const onUpdateFound = () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              notifyWebUpdate();
            }
          });
        };
        reg.addEventListener('updatefound', onUpdateFound);
        swCleanup = () => reg.removeEventListener('updatefound', onUpdateFound);
      });
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (swCleanup) swCleanup();
    };
  }, []);

  if (authLoading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--md-surface-container-low)',
          color: 'var(--md-on-surface-variant)',
          fontSize: 15,
          fontWeight: 600,
        }}
      >
        Loading your workspace…
      </div>
    );
  }

  const isWidgetMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('widget') === '1';

  if (needsLogin) {
    return <LoginScreen />;
  }

  if (isWidgetMode) {
    return (
      <Suspense fallback={null}>
        <WidgetModeView />
      </Suspense>
    );
  }

  const openNewTask = (prefill?: EditorState['prefill']) => {
    setEditor((prev) => ({
      open: true,
      sessionKey: (prev.sessionKey || 0) + 1,
      existingTask: null,
      prefill,
    }));
  };

  const openEditTask = (task: Task) => {
    setEditor((prev) => ({
      open: true,
      sessionKey: (prev.sessionKey || 0) + 1,
      existingTask: task,
    }));
  };

  const activeList =
    activeView.type === 'list'
      ? visibleLists.find((l) => l.id === activeView.listId) || visibleLists[0]
      : null;

  let pageTitle = 'Bandwidth';
  if (activeView.type === 'today') {
    const todayNice = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
    pageTitle = `Today · ${todayNice}`;
  } else if (activeView.type === 'all_tasks') {
    pageTitle = 'All Open Tasks';
  } else if (activeView.type === 'upcoming') {
    pageTitle = 'Upcoming';
  } else if (activeView.type === 'someday') {
    pageTitle = 'Someday';
  } else if (activeView.type === 'notes') {
    pageTitle = 'Notes';
  } else if (activeView.type === 'history') {
    pageTitle = 'History & Trends';
  } else if (activeView.type === 'help') {
    pageTitle = 'Help & User Guide';
  } else if (activeView.type === 'list' && activeList) {
    pageTitle = activeList.name;
  } else if (activeView.type === 'tags') {
    pageTitle = 'Tags';
  } else if (activeView.type === 'settings') {
    pageTitle = 'Settings & Import';
  }

  return (
    <>
      <AppShell
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenNewTask={() =>
          openNewTask(
            activeView.type === 'list' && activeList ? { listId: activeList.id } : undefined
          )
        }
        onOpenNewNote={() => setQuickCreateNoteOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        title={pageTitle}
      >
        {activeView.type === 'today' ? (
          <TodayView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
        ) : (
          <Suspense
            fallback={
              <div
                style={{
                  padding: 36,
                  textAlign: 'center',
                  color: 'var(--md-on-surface-variant)',
                  fontSize: 13.5,
                }}
              >
                Loading view…
              </div>
            }
          >
            {activeView.type === 'all_tasks' && (
              <AllTasksView onEditTask={openEditTask} />
            )}
            {activeView.type === 'upcoming' && (
              <UpcomingView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
            )}
            {activeView.type === 'someday' && (
              <SomedayView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
            )}
            {activeView.type === 'notes' && <NotesView />}
            {activeView.type === 'history' && <HistoryView onEditTask={openEditTask} />}
            {activeView.type === 'help' && <HelpGuideView />}
            {activeView.type === 'list' && activeList && (
              <ListView
                key={activeList.id}
                list={activeList}
                onEditTask={openEditTask}
                onOpenNewTask={openNewTask}
                onDeletedList={() => setActiveView({ type: 'today' })}
              />
            )}
            {activeView.type === 'tags' && (
              <TagsView initialTagId={activeView.tagId} onEditTask={openEditTask} />
            )}
            {activeView.type === 'settings' && (
              <SettingsView
                onPreviewMorningBriefing={() => setMorningBriefingOpen(true)}
                onOpenHelp={() => setActiveView({ type: 'help' })}
              />
            )}
          </Suspense>
        )}
      </AppShell>

      <Suspense fallback={null}>
        {editor.open && (
          <TaskEditorDialog
            key={editor.sessionKey || 0}
            existingTask={editor.existingTask}
            prefill={editor.prefill}
            onClose={() => setEditor((prev) => ({ ...prev, open: false }))}
          />
        )}

        {(quickEditNote || quickCreateNoteOpen) && (
          <NoteEditorDialog
            key={quickEditNote?.id ?? `new-note-${notePrefill?.sessionKey ?? 0}`}
            existingNote={quickEditNote}
            prefill={
              quickEditNote || !notePrefill
                ? undefined
                : {
                    title: notePrefill.title,
                    content: notePrefill.content,
                    attachments: notePrefill.attachments,
                  }
            }
            onClose={() => {
              setQuickEditNote(null);
              setQuickCreateNoteOpen(false);
              setNotePrefill(null);
            }}
          />
        )}

        {pendingShare && (
          <ShareIntakeDialog
            shared={pendingShare}
            onSaveAsTask={() => {
              const shared = pendingShare;
              setPendingShare(null);
              setEditor((prev) => ({
                open: true,
                sessionKey: (prev.sessionKey || 0) + 1,
                existingTask: null,
                prefill: {
                  title: shared.title,
                  notes: shared.notes,
                  attachments: shared.attachments,
                  scheduledDate: getTodayString(),
                },
              }));
            }}
            onSaveAsNote={() => {
              const shared = pendingShare;
              setPendingShare(null);
              setQuickEditNote(null);
              setNotePrefill((prev) => ({
                sessionKey: (prev?.sessionKey || 0) + 1,
                title: shared.title,
                content: shared.notes,
                attachments: shared.attachments,
              }));
              setQuickCreateNoteOpen(true);
            }}
            onClose={() => setPendingShare(null)}
          />
        )}

        {searchOpen && (
          <GlobalSearchModal
            onClose={() => setSearchOpen(false)}
            onSelectTask={(task) => openEditTask(task)}
            onSelectNote={(note) => {
              setActiveView({ type: 'notes' });
              setQuickEditNote(note);
            }}
            onSelectView={(view) => setActiveView(view)}
          />
        )}
        {morningBriefingOpen && (
          <MorningBriefingDialog
            onClose={() => setMorningBriefingOpen(false)}
            onEditTask={(task) => openEditTask(task)}
          />
        )}
      </Suspense>

      {availableUpdate && !celebration && (
        <UpdateAvailableBanner
          update={availableUpdate}
          onDismiss={() => {
            dismissedUpdateShaRef.current = availableUpdate.commitSha || 'dismissed';
            setAvailableUpdate(null);
          }}
          onStatusToast={(msg) => pushToast(msg)}
        />
      )}

      {celebration && (
        <CelebrationBanner
          title={celebration.title}
          subtitle={celebration.subtitle}
          onDismiss={() => setCelebration(null)}
        />
      )}
    </>
  );
};

export const App: React.FC = () => (
  <AppStoreProvider>
    <WorkspaceApp />
  </AppStoreProvider>
);

export default App;
