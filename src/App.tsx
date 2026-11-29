import React, { useEffect, useRef, useState } from 'react';
import { ActiveNavView, ComplexityLevel, Note, Task } from './types/models';
import { AppStoreProvider, useAppStore } from './data/store';
import { AppShell } from './components/AppShell';
import { TodayView } from './components/TodayView';
import { AllTasksView } from './components/AllTasksView';
import { UpcomingView } from './components/UpcomingView';
import { NotesView } from './components/NotesView';
import { HistoryView } from './components/HistoryView';
import { HelpGuideView } from './components/HelpGuideView';
import { WidgetModeView } from './components/WidgetModeView';
import { ListView } from './components/ListView';
import { TagsView } from './components/TagsView';
import { SettingsView } from './components/SettingsView';
import { TaskEditorDialog } from './components/TaskEditorDialog';
import { NoteEditorDialog } from './components/NoteEditorDialog';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { LoginScreen } from './components/LoginScreen';
import { CelebrationBanner } from './components/CelebrationBanner';
import { fireGoalConfetti } from './lib/confetti';
import { formatFriendlyDate, getTodayString } from './lib/dateUtils';
import { computeDailyBandwidthSummary, getEffectiveTaskBandwidth } from './lib/bandwidth';
import {
  consumeAndroidQuickAction,
  isNativeAndroid,
  listenAndroidQuickActions,
  syncAndroidWidget,
} from './lib/androidBridge';

interface EditorState {
  open: boolean;
  existingTask?: Task | null;
  prefill?: {
    title?: string;
    notes?: string;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    assigneeId?: string;
    assigneeIds?: string[];
    listId?: string;
    scheduledDate?: string | null;
  };
}

const WorkspaceApp: React.FC = () => {
  const {
    visibleLists,
    visibleTasks,
    calendarEvents,
    dailyOverrides,
    currentUser,
    authLoading,
    needsLogin,
  } = useAppStore();
  const [activeView, setActiveView] = useState<ActiveNavView>({ type: 'today' });
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [quickEditNote, setQuickEditNote] = useState<Note | null>(null);
  const [quickCreateNoteOpen, setQuickCreateNoteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [celebration, setCelebration] = useState<{ title: string; subtitle: string } | null>(null);
  const prevTodayProgressRef = useRef<{
    initialized: boolean;
    usedPct: number;
    todoCount: number;
    completedCount: number;
  }>({ initialized: false, usedPct: 0, todoCount: 0, completedCount: 0 });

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
      const combinedNotes = [sharedText, sharedUrl].filter(Boolean).join('\n');
      setEditor({
        open: true,
        existingTask: null,
        prefill: {
          title: sharedTitle || sharedText.slice(0, 80) || sharedUrl,
          notes: combinedNotes,
          scheduledDate: getTodayString(),
        },
      });
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Native Android Widget + Hanging Quick-Add Notification integration
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const handleAction = (action: string) => {
      if (action === 'new_task') {
        setEditor({
          open: true,
          existingTask: null,
          prefill: { scheduledDate: getTodayString() },
        });
      } else if (action === 'new_note') {
        setActiveView({ type: 'notes' });
        setQuickCreateNoteOpen(true);
      }
    };
    consumeAndroidQuickAction().then((pending) => {
      if (pending) handleAction(pending);
    });
    let cleanup: (() => void) | null = null;
    listenAndroidQuickActions(handleAction).then((unsub) => {
      cleanup = unsub;
    });
    return () => {
      if (cleanup) cleanup();
    };
  }, []);

  // Keep native Android home-screen widget in sync with Today's tasks & Bandwidth
  useEffect(() => {
    if (!isNativeAndroid() || authLoading || needsLogin) return;
    const today = getTodayString();
    const myTodayTasks = visibleTasks
      .filter(
        (t) =>
          t.assigneeId === currentUser.uid &&
          t.scheduledDate === today &&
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

    syncAndroidWidget({
      metricLabel: currentUser.bandwidth.metricName || 'Bandwidth',
      usedPercent: summary.totalExpectedPct,
      capacityPercent: summary.capacityPct,
      darkMode: isDark,
      tasks: myTodayTasks.slice(0, 5).map((t) => ({
        title: t.title,
        bandwidth: getEffectiveTaskBandwidth(t, currentUser.bandwidth),
        completed: t.status === 'done',
      })),
    });
  }, [visibleTasks, calendarEvents, dailyOverrides, currentUser, authLoading, needsLogin]);

  // Celebrate when completing daily Bandwidth goal or finishing all Today's tasks
  useEffect(() => {
    if (authLoading || needsLogin) return;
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
    if (!prev.initialized) {
      prevTodayProgressRef.current = {
        initialized: true,
        usedPct: summary.usedPct,
        todoCount: summary.todoCount,
        completedCount: summary.completedCount,
      };
      return;
    }

    const metricName = currentUser.bandwidth.metricName || 'Bandwidth';
    const justHitCap =
      summary.usedPct >= summary.capacityPct &&
      prev.usedPct < summary.capacityPct &&
      summary.completedCount > prev.completedCount;
    const justClearedAllToday =
      summary.todoCount === 0 &&
      summary.completedCount > 0 &&
      prev.todoCount > 0 &&
      summary.completedCount > prev.completedCount;

    if (justHitCap) {
      fireGoalConfetti();
      setCelebration({
        title: `Daily ${metricName} Complete!`,
        subtitle: `Great job — you completed ${summary.usedPct}% of your ${summary.capacityPct}% goal today.`,
      });
    } else if (justClearedAllToday) {
      fireGoalConfetti();
      setCelebration({
        title: "All Today's Tasks Done!",
        subtitle: `Awesome work wrapping up everything on your plate (${summary.usedPct}% ${metricName.toLowerCase()} completed).`,
      });
    }

    prevTodayProgressRef.current = {
      initialized: true,
      usedPct: summary.usedPct,
      todoCount: summary.todoCount,
      completedCount: summary.completedCount,
    };
  }, [visibleTasks, calendarEvents, dailyOverrides, currentUser, authLoading, needsLogin]);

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
    return <WidgetModeView />;
  }

  const openNewTask = (prefill?: EditorState['prefill']) => {
    setEditor({ open: true, existingTask: null, prefill });
  };

  const openEditTask = (task: Task) => {
    setEditor({ open: true, existingTask: task });
  };

  const activeList =
    activeView.type === 'list'
      ? visibleLists.find((l) => l.id === activeView.listId) || visibleLists[0]
      : null;

  let pageTitle = `Today — ${formatFriendlyDate(getTodayString())}`;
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
        onOpenNewTask={() => openNewTask()}
        onOpenNewNote={() => setQuickCreateNoteOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        title={pageTitle}
      >
        {activeView.type === 'today' && (
          <TodayView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
        )}
        {activeView.type === 'all_tasks' && (
          <AllTasksView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
        )}
        {activeView.type === 'upcoming' && (
          <UpcomingView onEditTask={openEditTask} onOpenNewTask={openNewTask} />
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
        {activeView.type === 'settings' && <SettingsView />}
      </AppShell>

      {editor.open && (
        <TaskEditorDialog
          existingTask={editor.existingTask}
          prefill={editor.prefill}
          onClose={() => setEditor({ open: false })}
        />
      )}

      {(quickEditNote || quickCreateNoteOpen) && (
        <NoteEditorDialog
          existingNote={quickEditNote}
          onClose={() => {
            setQuickEditNote(null);
            setQuickCreateNoteOpen(false);
          }}
        />
      )}

      {celebration && (
        <CelebrationBanner
          title={celebration.title}
          subtitle={celebration.subtitle}
          onDismiss={() => setCelebration(null)}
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
    </>
  );
};

export const App: React.FC = () => (
  <AppStoreProvider>
    <WorkspaceApp />
  </AppStoreProvider>
);

export default App;
