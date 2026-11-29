import React, { useEffect, useState } from 'react';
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
import { formatFriendlyDate, getTodayString } from './lib/dateUtils';

interface EditorState {
  open: boolean;
  existingTask?: Task | null;
  prefill?: {
    title?: string;
    notes?: string;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    assigneeId?: string;
    listId?: string;
    scheduledDate?: string | null;
  };
}

const WorkspaceApp: React.FC = () => {
  const { visibleLists, authLoading, needsLogin } = useAppStore();
  const [activeView, setActiveView] = useState<ActiveNavView>({ type: 'today' });
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [quickEditNote, setQuickEditNote] = useState<Note | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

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

      {quickEditNote && (
        <NoteEditorDialog
          existingNote={quickEditNote}
          onClose={() => setQuickEditNote(null)}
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
