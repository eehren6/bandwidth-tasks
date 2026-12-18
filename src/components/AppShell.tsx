import React, { useState } from 'react';
import { ActiveNavView } from '../types/models';
import { useAppStore } from '../data/store';
import { ToastViewport } from '../data/toastContext';
import { getMetricTerminology } from '../config/terminology';
import { isActionableTask } from '../lib/bandwidth';
import { getTodayString } from '../lib/dateUtils';
import { CreateListDialog } from './CreateListDialog';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';

interface AppShellProps {
  activeView: ActiveNavView;
  onSelectView: (view: ActiveNavView) => void;
  onOpenNewTask: () => void;
  onOpenNewNote?: () => void;
  onOpenSearch: () => void;
  title: string;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeView,
  onSelectView,
  onOpenNewTask,
  onOpenNewNote,
  onOpenSearch,
  title,
  children,
}) => {
  const {
    mode,
    firebaseReady,
    currentUser,
    allMembers,
    visibleLists,
    visibleTasks,
    pendingAssignedTasks,
    visibleNotes,
    switchDemoUser,
    signInWithGoogle,
    updateThemeSettings,
    updateList,
  } = useAppStore();

  const [createListOpen, setCreateListOpen] = useState(false);
  const [mobileListsOpen, setMobileListsOpen] = useState(false);

  const metric = getMetricTerminology(currentUser.bandwidth.metricName);
  const today = getTodayString();

  const todayCount = visibleTasks.filter(
    (t) =>
      t.status === 'todo' &&
      isActionableTask(t) &&
      t.assigneeId === currentUser.uid &&
      t.scheduledDate !== null &&
      t.scheduledDate <= today
  ).length;

  const openCount = visibleTasks.filter(
    (t) =>
      t.status === 'todo' &&
      !t.isSomeday &&
      isActionableTask(t) &&
      t.assigneeId === currentUser.uid
  ).length;

  const somedayCount = visibleTasks.filter(
    (t) =>
      t.status === 'todo' &&
      Boolean(t.isSomeday) &&
      isActionableTask(t) &&
      t.assigneeId === currentUser.uid
  ).length;

  const toggleLightDark = () => {
    const next = currentUser.theme.mode === 'dark' ? 'light' : 'dark';
    updateThemeSettings({ mode: next });
  };

  return (
    <div className="app-shell">
      {/* Desktop Material 3 Navigation Drawer */}
      <aside className="nav-drawer">
        <div className="brand-header">
          <div className="brand-logo">
            <Icon name="speed" size={20} filled />
          </div>
          <div>
            <div className="brand-title">{metric.singular}</div>
            <div className="brand-sub">Tasks &amp; Notes</div>
          </div>
        </div>

        <button type="button" className="fab-desktop" onClick={onOpenNewTask}>
          <Icon name="add" size={22} />
          New Task
        </button>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <button
            type="button"
            className={`nav-item ${activeView.type === 'today' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'today' })}
          >
            <Icon name="today" filled={activeView.type === 'today'} />
            <span>Today</span>
            {todayCount > 0 && <span className="nav-item-badge">{todayCount}</span>}
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'all_tasks' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'all_tasks' })}
          >
            <Icon name="checklist_rtl" filled={activeView.type === 'all_tasks'} />
            <span>All Open Tasks</span>
            {(openCount > 0 || pendingAssignedTasks.length > 0) && (
              <span className="nav-item-badge">
                {openCount}
                {pendingAssignedTasks.length > 0 ? ` · ${pendingAssignedTasks.length} new` : ''}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'upcoming' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'upcoming' })}
          >
            <Icon name="calendar_view_week" filled={activeView.type === 'upcoming'} />
            <span>Upcoming (7d)</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'someday' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'someday' })}
          >
            <Icon name="cloud_queue" filled={activeView.type === 'someday'} />
            <span>Someday</span>
            {somedayCount > 0 && <span className="nav-item-badge">{somedayCount}</span>}
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'notes' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'notes' })}
          >
            <Icon name="sticky_note_2" filled={activeView.type === 'notes'} />
            <span>Notes</span>
            {visibleNotes.length > 0 && (
              <span className="nav-item-badge">{visibleNotes.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'tags' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'tags' })}
          >
            <Icon name="label" filled={activeView.type === 'tags'} />
            <span>Tags</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'history' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'history' })}
          >
            <Icon name="history" filled={activeView.type === 'history'} />
            <span>History &amp; Trends</span>
          </button>
        </nav>

        <div className="nav-section-label primary-lists-heading">
          <span>Task Lists</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => setCreateListOpen(true)}
            aria-label="Create custom list"
            title="Create custom list"
          >
            <Icon name="add" size={20} />
          </button>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
          {visibleLists.map((list) => {
            const count = visibleTasks.filter(
              (t) => t.listId === list.id && t.status === 'todo' && !t.archived && !t.isSomeday
            ).length;
            const isActive = activeView.type === 'list' && activeView.listId === list.id;
            return (
              <button
                key={list.id}
                type="button"
                className={`nav-item task-list-nav-item ${isActive ? 'active' : ''}`}
                onClick={() => onSelectView({ type: 'list', listId: list.id })}
              >
                <span
                  className="task-list-nav-icon"
                  style={{
                    background: isActive ? 'rgba(0, 0, 0, 0.08)' : `${list.color}1f`,
                    color: isActive ? 'currentColor' : list.color,
                  }}
                >
                  <Icon name={list.icon} size={17} filled={isActive} />
                </span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {list.name}
                </span>
                {list.isFavorite && (
                  <Icon
                    name="star"
                    size={15}
                    filled
                    style={{ color: '#d97706', flexShrink: 0 }}
                  />
                )}
                {list.isPrivate && <Icon name="lock" size={14} style={{ opacity: 0.7 }} />}
                {count > 0 && <span className="nav-item-badge">{count}</span>}
              </button>
            );
          })}

          <button
            type="button"
            className="nav-item"
            style={{ opacity: 0.85, marginTop: 4 }}
            onClick={() => setCreateListOpen(true)}
          >
            <Icon name="playlist_add" size={20} />
            <span>New Custom List</span>
          </button>
        </nav>

        <div style={{ borderTop: '1px solid var(--md-outline-variant)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <button
            type="button"
            className={`nav-item ${activeView.type === 'help' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'help' })}
          >
            <Icon name="menu_book" filled={activeView.type === 'help'} />
            <span>Help &amp; Guide</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView.type === 'settings' ? 'active' : ''}`}
            onClick={() => onSelectView({ type: 'settings' })}
          >
            <Icon name="settings" filled={activeView.type === 'settings'} />
            <span>Settings &amp; Import</span>
          </button>
        </div>
      </aside>

      {/* Main Content Surface */}
      <div className="main-surface">
        <header className="top-bar">
          <div className="top-bar-left">
            <h1 className="top-bar-title">{title}</h1>
            {mode === 'demo' && (
              <span
                className="meta-badge"
                title="Local preview mode — switch accounts or add up to 5 members in Settings"
              >
                Preview
              </span>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={toggleLightDark}
              aria-label="Toggle Light or Dark mode"
              title="Toggle Light / Dark mode"
              style={{ width: 34, height: 34, marginLeft: 'auto', flexShrink: 0 }}
            >
              <Icon name={currentUser.theme.mode === 'dark' ? 'light_mode' : 'dark_mode'} size={20} />
            </button>
          </div>

          <div className="top-bar-right">
            {/* Prominent Sign-In pill when in Preview Mode, or signed-in Google account pill */}
            {mode === 'demo' && firebaseReady && (
              <button
                type="button"
                className="btn btn-filled btn-sm"
                onClick={signInWithGoogle}
                title="Sign in with your Google account"
              >
                <Icon name="login" size={16} />
                Sign In
              </button>
            )}

            {mode === 'firebase' && (
              <button
                type="button"
                className="account-pill-btn active"
                style={{
                  border: '1px solid var(--md-outline-variant)',
                  background: 'var(--md-surface-container)',
                }}
                onClick={() => onSelectView({ type: 'settings' })}
                title={`Signed in as ${currentUser.email}`}
              >
                <span className="avatar-circle sm" style={{ background: currentUser.avatarColor }}>
                  {currentUser.initials}
                </span>
                <span style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {currentUser.displayName}
                </span>
              </button>
            )}

            {/* Demo workspace member switcher (pills for <=3 members, select for 4-5 members) */}
            {mode === 'demo' && allMembers.length > 1 && allMembers.length <= 3 && (
              <div className="account-switcher" title="Switch active workspace member">
                {allMembers.map((member) => (
                  <button
                    key={member.uid}
                    type="button"
                    className={`account-pill-btn ${member.uid === currentUser.uid ? 'active' : ''}`}
                    onClick={() => switchDemoUser(member.uid)}
                  >
                    <span className="avatar-circle sm" style={{ background: member.avatarColor }}>
                      {member.initials}
                    </span>
                    <span>{member.displayName}</span>
                  </button>
                ))}
              </div>
            )}

            {mode === 'demo' && allMembers.length > 3 && (
              <select
                className="m3-select"
                value={currentUser.uid}
                onChange={(e) => switchDemoUser(e.target.value)}
                style={{ width: 'auto', padding: '5px 10px', fontSize: 12.5, borderRadius: 9999 }}
                title="Switch active workspace member"
              >
                {allMembers.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={onOpenSearch}
              aria-label="Search tasks, notes and lists"
              title="Search tasks, notes & lists (Ctrl+K)"
              style={{ width: 42, height: 42 }}
            >
              <Icon name="search" size={24} />
            </button>

            <button
              type="button"
              className={`btn btn-sm ${activeView.type === 'history' ? 'btn-filled' : 'btn-tonal'}`}
              onClick={() => onSelectView({ type: 'history' })}
              aria-label="History and Bandwidth Analytics"
              title="Bandwidth History & Analytics"
              style={{ fontWeight: 700, padding: '6px 11px', gap: 5 }}
            >
              <Icon name="bar_chart" size={18} filled />
              <span>History</span>
            </button>

            <button
              type="button"
              className={`btn btn-sm ${activeView.type === 'settings' ? 'btn-filled' : 'btn-tonal'}`}
              onClick={() => onSelectView({ type: 'settings' })}
              aria-label="Settings and customization"
              title="Settings, TickTick Import & Customization"
              style={{ padding: '7px 10px' }}
            >
              <Icon name="tune" size={23} />
            </button>
          </div>
        </header>

        <main className="content-scroll">{children}</main>
      </div>

      {/* Mobile Floating Action Button */}
      {/* Contextual Mobile FAB (New Note on Notes tab, New Task everywhere else) */}
      <button
        type="button"
        className="mobile-fab"
        onClick={activeView.type === 'notes' && onOpenNewNote ? onOpenNewNote : onOpenNewTask}
        aria-label={activeView.type === 'notes' ? 'New Note' : 'New Task'}
        title={activeView.type === 'notes' ? 'New Note' : 'New Task'}
      >
        <Icon name={activeView.type === 'notes' ? 'note_add' : 'add'} size={26} />
      </button>

      {/* Mobile Bottom Navigation Bar (Material 3 — 5 daily tabs, Settings lives in top bar & drawer) */}
      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${activeView.type === 'today' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'today' })}
        >
          <span className="mobile-nav-pill">
            <Icon name="today" filled={activeView.type === 'today'} />
          </span>
          Today
        </button>

        <button
          type="button"
          className={`mobile-nav-btn ${activeView.type === 'upcoming' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'upcoming' })}
        >
          <span className="mobile-nav-pill">
            <Icon name="calendar_view_week" filled={activeView.type === 'upcoming'} />
          </span>
          7-Day
        </button>

        <button
          type="button"
          className={`mobile-nav-btn ${activeView.type === 'all_tasks' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'all_tasks' })}
        >
          <span className="mobile-nav-pill">
            <Icon name="checklist_rtl" filled={activeView.type === 'all_tasks'} />
          </span>
          Open
        </button>

        <button
          type="button"
          className={`mobile-nav-btn ${activeView.type === 'notes' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'notes' })}
        >
          <span className="mobile-nav-pill">
            <Icon name="sticky_note_2" filled={activeView.type === 'notes'} />
          </span>
          Notes
        </button>

        <button
          type="button"
          className={`mobile-nav-btn ${
            activeView.type === 'list' ||
            activeView.type === 'tags' ||
            activeView.type === 'someday' ||
            activeView.type === 'history'
              ? 'active'
              : ''
          }`}
          onClick={() => setMobileListsOpen(true)}
        >
          <span className="mobile-nav-pill">
            <Icon
              name="checklist"
              filled={activeView.type === 'list' || activeView.type === 'tags'}
            />
          </span>
          Lists
        </button>
      </nav>

      {/* Mobile Lists, Views & Settings Bottom Sheet */}
      {mobileListsOpen && (
        <ModalDialog
          onClose={() => setMobileListsOpen(false)}
          ariaLabel="Lists and More"
          surfaceStyle={{ maxWidth: 420 }}
        >
          <div className="dialog-header">
            <h3 style={{ fontSize: 17 }}>Lists &amp; More</h3>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMobileListsOpen(false)}
              aria-label="Close Lists and More"
            >
              <Icon name="close" />
            </button>
          </div>
            <div className="dialog-body" style={{ gap: 6 }}>
              <div
                className="nav-section-label primary-lists-heading"
                style={{ padding: '2px 6px 4px' }}
              >
                <span>Task Lists</span>
              </div>

              {visibleLists.map((list) => {
                const count = visibleTasks.filter(
                  (t) => t.listId === list.id && t.status === 'todo' && !t.archived && !t.isSomeday
                ).length;
                const isActive = activeView.type === 'list' && activeView.listId === list.id;
                return (
                  <div
                    key={list.id}
                    style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                  >
                    <button
                      type="button"
                      className={`nav-item task-list-nav-item ${isActive ? 'active' : ''}`}
                      style={{ flex: 1, minWidth: 0 }}
                      onClick={() => {
                        onSelectView({ type: 'list', listId: list.id });
                        setMobileListsOpen(false);
                      }}
                    >
                      <span
                        className="task-list-nav-icon"
                        style={{
                          background: isActive ? 'rgba(0, 0, 0, 0.08)' : `${list.color}1f`,
                          color: isActive ? 'currentColor' : list.color,
                        }}
                      >
                        <Icon name={list.icon} size={17} filled={isActive} />
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {list.name}
                      </span>
                      {list.isPrivate && <Icon name="lock" size={14} style={{ opacity: 0.7 }} />}
                      {count > 0 && <span className="nav-item-badge">{count}</span>}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 32, height: 32, flexShrink: 0 }}
                      aria-label={list.isFavorite ? `Remove ${list.name} from favorites` : `Favorite ${list.name}`}
                      aria-pressed={Boolean(list.isFavorite)}
                      title={list.isFavorite ? 'Unfavorite list' : 'Favorite list'}
                      onClick={() => updateList(list.id, { isFavorite: !list.isFavorite })}
                    >
                      <Icon
                        name="star"
                        size={18}
                        filled={Boolean(list.isFavorite)}
                        style={{ color: list.isFavorite ? '#d97706' : 'var(--md-on-surface-variant)' }}
                      />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                className="nav-item"
                style={{ fontSize: 15, fontWeight: 600 }}
                onClick={() => {
                  setMobileListsOpen(false);
                  setCreateListOpen(true);
                }}
              >
                <Icon name="playlist_add" size={22} style={{ color: 'var(--md-primary)' }} />
                <span style={{ color: 'var(--md-primary)' }}>New Custom List</span>
              </button>

              <div style={{ borderTop: '1px solid var(--md-outline-variant)', margin: '8px 0 4px' }} />

              <button
                type="button"
                className={`nav-item ${activeView.type === 'someday' ? 'active' : ''}`}
                onClick={() => {
                  onSelectView({ type: 'someday' });
                  setMobileListsOpen(false);
                }}
              >
                <Icon name="cloud_queue" />
                <span>Someday</span>
                {somedayCount > 0 && <span className="nav-item-badge">{somedayCount}</span>}
              </button>

              <button
                type="button"
                className={`nav-item ${activeView.type === 'history' ? 'active' : ''}`}
                onClick={() => {
                  onSelectView({ type: 'history' });
                  setMobileListsOpen(false);
                }}
              >
                <Icon name="history" />
                <span>History &amp; Trends</span>
              </button>

              <button
                type="button"
                className={`nav-item ${activeView.type === 'tags' ? 'active' : ''}`}
                onClick={() => {
                  onSelectView({ type: 'tags' });
                  setMobileListsOpen(false);
                }}
              >
                <Icon name="label" />
                <span>Browse by Tags</span>
              </button>
            </div>
        </ModalDialog>
      )}

      {/* Custom List Creation Dialog */}
      {createListOpen && (
        <CreateListDialog
          onClose={() => setCreateListOpen(false)}
          onCreated={(created) => onSelectView({ type: 'list', listId: created.id })}
        />
      )}

      {/* Material 3 Snackbar Toasts (isolated from AppShell re-renders) */}
      <ToastViewport />
    </div>
  );
};
