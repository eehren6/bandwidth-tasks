import React, { useEffect, useMemo, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  ComplexityLevel,
  ListSortMode,
  MAX_WORKSPACE_MEMBERS,
  MorningBriefingMode,
} from '../types/models';
import { useAppStore } from '../data/store';
import { getFirebaseAuth, getFirebaseFunctions } from '../lib/firebase';
import { MATERIAL_YOU_PRESETS } from '../lib/theme';
import { COMPLEXITY_META } from '../lib/bandwidth';
import { SORT_MODE_OPTIONS } from '../lib/taskSorting';
import { getLocalTimezone } from '../lib/morningBriefing';
import { parseTasksCsv } from '../lib/ticktickImport';
import { buildWorkspaceExportCsv, exportCsvFile } from '../lib/dataExport';
import { getTodayString } from '../lib/dateUtils';
import {
  downloadAndInstallAndroidUpdate,
  getAndroidNativeSettings,
  isNativeAndroid,
  openExternalUrl,
  pinAndroidVoiceShortcut,
  setAndroidQuickAddNotification,
  setAndroidVoiceLauncherEnabled,
  setAndroidVoiceSaveMode,
  startAndroidVoiceCapture,
  syncAndroidWidget,
} from '../lib/androidBridge';
import { DEFAULT_VOICE_SAVE_MODE, VoiceSaveMode } from '../lib/voiceTask';
import {
  checkForAndroidUpdate,
  getCurrentBuildId,
  triggerWebServiceWorkerCheck,
} from '../lib/updater';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const AVATAR_COLORS = ['#1a73e8', '#006a6a', '#6750a4', '#b3472a', '#1e6e3e', '#9c3b65', '#8d6000'];

type SettingsSectionId =
  | 'profile'
  | 'bandwidth'
  | 'appearance'
  | 'notifications'
  | 'calendar'
  | 'data';

const SETTINGS_SECTIONS: Array<{
  id: SettingsSectionId;
  label: string;
  icon: string;
}> = [
  { id: 'profile', label: 'Profile & Workspace', icon: 'group' },
  { id: 'bandwidth', label: 'Bandwidth', icon: 'speed' },
  { id: 'appearance', label: 'Appearance & Layout', icon: 'palette' },
  { id: 'notifications', label: 'Alerts & Android', icon: 'notifications_active' },
  { id: 'calendar', label: 'Calendar Sync', icon: 'calendar_month' },
  { id: 'data', label: 'Import & Data', icon: 'upload_file' },
];

interface NumericDraftInputProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  className?: string;
  style?: React.CSSProperties;
  onCommit: (next: number) => void;
}

const NumericDraftInput: React.FC<NumericDraftInputProps> = ({
  value,
  min,
  max,
  step = 1,
  className = 'm3-input',
  style,
  onCommit,
}) => {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const commit = () => {
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || draft.trim() === '') {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      className={className}
      style={style}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
    />
  );
};

interface SettingsViewProps {
  onPreviewMorningBriefing?: () => void;
  onOpenHelp?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onPreviewMorningBriefing,
  onOpenHelp,
}) => {
  const {
    mode,
    firebaseReady,
    household,
    currentUser,
    allMembers,
    visibleTasks,
    visibleNotes,
    visibleLists,
    tags,
    updateCurrentUserProfile,
    updateThemeSettings,
    updateDashboardSettings,
    updateBandwidthSettings,
    updateMorningBriefingSettings,
    addDemoMember,
    removeDemoMember,
    importTickTickBackup,
    signInWithGoogle,
    signOutGoogle,
    deleteMyAccount,
    joinHouseholdByCode,
    rotateInviteCode,
    calendarConnected,
    calendarSyncing,
    lastCalendarSyncAt,
    connectGoogleCalendar,
    disconnectGoogleCalendar,
    syncGoogleCalendarNow,
    updateSelectedCalendars,
    updateTaskCalendarId,
    addIcsCalendarFeed,
    removeIcsCalendarFeed,
    toggleIcsCalendarFeed,
    syncIcsFeedsNow,
    driveConnected,
    driveSyncing,
    lastDriveSyncAt,
    connectGoogleDrive,
    disconnectGoogleDrive,
    syncGoogleDriveNow,
    updateGoogleDriveSettings,
    enableNotifications,
    resetDemoData,
    pushToast,
  } = useAppStore();

  const [joinCode, setJoinCode] = useState('');
  const [rotatingCode, setRotatingCode] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [icsFeedName, setIcsFeedName] = useState('');
  const [icsFeedUrl, setIcsFeedUrl] = useState('');

  // Native Android Widget, Voice Launcher & Persistent Quick-Add Notification controls
  const nativeAndroid = isNativeAndroid();
  const [widgetAlpha, setWidgetAlpha] = useState<number>(88);
  const [quickAddNotif, setQuickAddNotif] = useState<boolean>(false);
  const [voiceLauncherEnabled, setVoiceLauncherEnabled] = useState<boolean>(false);
  const [voiceSaveMode, setVoiceSaveMode] = useState<VoiceSaveMode>(DEFAULT_VOICE_SAVE_MODE);
  const [selfUpdateSupported, setSelfUpdateSupported] = useState<boolean>(false);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [sendingTestEmail, setSendingTestEmail] = useState<boolean>(false);

  const handleSendTestBriefingEmail = async () => {
    if (mode !== 'firebase') {
      pushToast('Sign in with Google to send a live test briefing email');
      return;
    }
    const fns = getFirebaseFunctions();
    if (!fns) {
      pushToast('Firebase Functions is unavailable in this session');
      return;
    }
    setSendingTestEmail(true);
    try {
      const callable = httpsCallable<
        { timezone?: string },
        { ok: boolean; to: string; provider: string }
      >(fns, 'sendTestMorningBriefingEmail');
      const res = await callable({
        timezone: currentUser.morningBriefing?.timezone || getLocalTimezone(),
      });
      pushToast(`Test briefing email sent to ${res.data.to}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send test email';
      pushToast(`Email test failed: ${msg}`);
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      if (nativeAndroid) {
        if (!selfUpdateSupported) {
          pushToast('App updates are managed via Google Play');
          return;
        }
        const update = await checkForAndroidUpdate();
        if (!update) {
          pushToast(`You're on the latest build (${getCurrentBuildId()})`);
          return;
        }
        pushToast(`Downloading update (${update.commitSha})…`);
        const res = await downloadAndInstallAndroidUpdate(update.downloadUrl);
        if (res.needsPermission) {
          pushToast('Enable "Allow from this source" in Android Settings, then tap Check for Updates again');
        } else if (res.ok) {
          pushToast('Opening Android installer…');
        }
      } else {
        const hasNewSw = await triggerWebServiceWorkerCheck();
        if (hasNewSw) {
          pushToast('New web version ready — reloading…');
          window.setTimeout(() => window.location.reload(), 600);
        } else {
          pushToast('You are on the latest web version!');
        }
      }
    } catch {
      pushToast('Could not check for updates right now');
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    if (!nativeAndroid) return;
    let cancelled = false;
    getAndroidNativeSettings().then((s) => {
      if (cancelled) return;
      setWidgetAlpha(s.widgetAlpha);
      setQuickAddNotif(s.quickAddNotificationEnabled);
      setVoiceLauncherEnabled(s.voiceLauncherEnabled);
      setVoiceSaveMode(s.voiceSaveMode);
      setSelfUpdateSupported(s.selfUpdateSupported);
    });
    return () => {
      cancelled = true;
    };
  }, [nativeAndroid]);

  const handleWidgetAlphaChange = (val: number) => {
    const clamped = Math.max(25, Math.min(100, val));
    setWidgetAlpha(clamped);
    syncAndroidWidget({ alphaPercent: clamped });
  };

  const handleToggleQuickAddNotif = async () => {
    const next = !quickAddNotif;
    try {
      const enabled = await setAndroidQuickAddNotification(next);
      setQuickAddNotif(enabled);
      pushToast(
        enabled
          ? 'Persistent Quick-Add bar pinned to your notification shade'
          : 'Persistent Quick-Add notification removed'
      );
    } catch {
      pushToast('Please allow Notifications permission to pin the Quick-Add bar');
    }
  };

  const handleToggleVoiceLauncher = async () => {
    const next = !voiceLauncherEnabled;
    try {
      const enabled = await setAndroidVoiceLauncherEnabled(next);
      setVoiceLauncherEnabled(enabled);
      pushToast(
        enabled
          ? '"Bandwidth Voice" added to your app drawer (try "Hey Google, open Bandwidth Voice")'
          : '"Bandwidth Voice" removed from your app drawer'
      );
    } catch {
      pushToast('Could not update Bandwidth Voice launcher');
    }
  };

  const handleVoiceSaveModeChange = async (mode: VoiceSaveMode) => {
    setVoiceSaveMode(mode);
    const saved = await setAndroidVoiceSaveMode(mode);
    setVoiceSaveMode(saved);
  };

  const handlePinVoiceShortcut = async () => {
    const ok = await pinAndroidVoiceShortcut();
    pushToast(
      ok
        ? 'Confirm the Android prompt to pin "Bandwidth Voice" to your home screen'
        : 'Your launcher does not support pinning shortcuts automatically'
    );
  };

  const handleTestVoiceCapture = async () => {
    const ok = await startAndroidVoiceCapture();
    if (!ok) {
      pushToast('Voice input is not available on this device');
    }
  };

  // TickTick CSV import state
  const [tickTickCsvText, setTickTickCsvText] = useState<string>('');
  const [tickTickFileName, setTickTickFileName] = useState<string>('');
  const [includeCompleted, setIncludeCompleted] = useState<boolean>(false);
  const [mapPriority, setMapPriority] = useState<boolean>(true);
  const [importSummaryMsg, setImportSummaryMsg] = useState<string>('');
  const [exportIncludeCompleted, setExportIncludeCompleted] = useState<boolean>(true);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const result = buildWorkspaceExportCsv({
        tasks: visibleTasks,
        notes: visibleNotes,
        lists: visibleLists,
        tags,
        members: allMembers,
        bandwidthSettings: currentUser.bandwidth,
        includeCompletedTasks: exportIncludeCompleted,
      });
      const filename = `bandwidth-export-${getTodayString()}.csv`;
      const target = await exportCsvFile(filename, result.csv);
      pushToast(
        target === 'android'
          ? `Prepared ${filename} (${result.taskCount} tasks, ${result.noteCount} notes)`
          : `Exported ${result.taskCount} tasks and ${result.noteCount} notes to ${filename}`
      );
    } catch {
      pushToast('Could not export workspace CSV right now');
    } finally {
      setExportingCsv(false);
    }
  };

  const tickTickPreview = useMemo(() => {
    if (!tickTickCsvText) return null;
    return parseTasksCsv(tickTickCsvText, {
      includeCompleted,
      mapPriorityToComplexity: mapPriority,
    });
  }, [tickTickCsvText, includeCompleted, mapPriority]);

  const handleTickTickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setTickTickCsvText(text);
    setTickTickFileName(file.name);
    setImportSummaryMsg('');
    e.target.value = '';
  };

  const runTickTickImport = async () => {
    if (!tickTickPreview || tickTickPreview.warnings.length > 0) return;
    try {
      const stats = await importTickTickBackup(tickTickPreview);
      setImportSummaryMsg(
        `Imported ${stats.tasksImported} tasks, ${stats.notesImported} notes, ${stats.listsCreated} lists, and ${stats.tagsCreated} tags.`
      );
      setTickTickCsvText('');
      setTickTickFileName('');
    } catch (err) {
      setImportSummaryMsg(
        err instanceof Error ? `Import failed: ${err.message}` : 'Import failed — please try again.'
      );
    }
  };

  const handleWeekdayCapChange = (dayIdx: number, val: number) => {
    const next = [...currentUser.bandwidth.weekdayCapacity] as [
      number,
      number,
      number,
      number,
      number,
      number,
      number
    ];
    next[dayIdx] = Math.max(10, Math.min(200, val || 100));
    updateBandwidthSettings({ weekdayCapacity: next });
  };

  const handleMultiplierChange = (lvl: ComplexityLevel, val: number) => {
    updateBandwidthSettings({
      complexityMultipliers: {
        ...currentUser.bandwidth.complexityMultipliers,
        [lvl]: Math.max(0.25, Math.min(4, val || 1)),
      },
    });
  };

  const copyInviteCode = () => {
    navigator.clipboard?.writeText(household.inviteCode);
    pushToast(`Copied workspace invite code: ${household.inviteCode}`);
  };

  const [activeSection, setActiveSection] = useState<SettingsSectionId>('profile');
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const sectionRefs = useRef<Partial<Record<SettingsSectionId, HTMLDivElement | null>>>({});
  const navMenuRef = useRef<HTMLDivElement | null>(null);
  const jumpLockUntilRef = useRef<number>(0);

  const activeSectionMeta = SETTINGS_SECTIONS.find((s) => s.id === activeSection) || SETTINGS_SECTIONS[0];
  const activeSectionLabel =
    activeSectionMeta.id === 'bandwidth'
      ? currentUser.bandwidth.metricName || 'Bandwidth'
      : activeSectionMeta.label;

  const jumpToSection = (sectionId: SettingsSectionId) => {
    setActiveSection(sectionId);
    setNavMenuOpen(false);
    jumpLockUntilRef.current = Date.now() + 700;
    const el = sectionRefs.current[sectionId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (!navMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (navMenuRef.current && !navMenuRef.current.contains(e.target as Node)) {
        setNavMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [navMenuOpen]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const elements = SETTINGS_SECTIONS.map((s) => sectionRefs.current[s.id]).filter(
      (el): el is HTMLDivElement => Boolean(el)
    );
    if (elements.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < jumpLockUntilRef.current) return;
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute('data-settings-section') as SettingsSectionId | null;
          if (id) setActiveSection(id);
        }
      },
      { rootMargin: '-68px 0px -55% 0px', threshold: 0 }
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="content-container">
      {/* Compact Sticky Hamburger Jump Menu (never covers settings content) */}
      <div ref={navMenuRef} className="settings-jump-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="settings-hamburger-trigger"
            style={{ flex: 1, minWidth: 0 }}
            aria-label="Settings sections menu"
            aria-expanded={navMenuOpen}
            aria-controls="settings-jump-menu"
            onClick={() => setNavMenuOpen((open) => !open)}
          >
            <Icon name={navMenuOpen ? 'close' : 'menu'} size={20} />
            <span className="settings-hamburger-current">
              <Icon name={activeSectionMeta.icon} size={15} filled />
              <span>{activeSectionLabel}</span>
            </span>
            <Icon
              name={navMenuOpen ? 'expand_less' : 'expand_more'}
              size={18}
              style={{ marginLeft: 'auto', opacity: 0.75 }}
            />
          </button>

          {onOpenHelp && (
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              style={{ flexShrink: 0, whiteSpace: 'nowrap', height: 42, padding: '0 12px' }}
              onClick={onOpenHelp}
              title="Open Help & User Guide"
            >
              <Icon name="menu_book" size={18} />
              <span>Help</span>
            </button>
          )}
        </div>

        {navMenuOpen && (
          <nav
            id="settings-jump-menu"
            role="tablist"
            aria-label="Settings sections"
            className="settings-jump-dropdown"
          >
            {SETTINGS_SECTIONS.map((sec) => {
              const isSelected = activeSection === sec.id;
              const label =
                sec.id === 'bandwidth' ? currentUser.bandwidth.metricName || 'Bandwidth' : sec.label;
              return (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`chip ${isSelected ? 'selected' : ''}`}
                  onClick={() => jumpToSection(sec.id)}
                >
                  <Icon name={sec.icon} size={16} filled={isSelected} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      <div
        id="settings-section-profile"
        data-settings-section="profile"
        ref={(el) => {
          sectionRefs.current.profile = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="group" size={16} />
          <span>Profile &amp; Workspace</span>
        </div>
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            className="avatar-circle"
            style={{ width: 34, height: 34, fontSize: 14, background: currentUser.avatarColor }}
          >
            {currentUser.initials}
          </span>
          <div>
            <h2 style={{ fontSize: 18 }}>Your Profile &amp; Privacy</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Your daily {currentUser.bandwidth.metricName} is always private to you
            </div>
          </div>
        </div>

        <div className="grid-2">
          <div className="field-group">
            <label className="field-label">Display Name</label>
            <input
              type="text"
              className="m3-input"
              value={currentUser.displayName}
              onChange={(e) => updateCurrentUserProfile({ displayName: e.target.value })}
              placeholder="Your name"
            />
          </div>
          <div className="field-group">
            <label className="field-label">Avatar Color</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 6, flexWrap: 'wrap' }}>
              {AVATAR_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => updateCurrentUserProfile({ avatarColor: hex })}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    background: hex,
                    border:
                      currentUser.avatarColor === hex
                        ? '3px solid var(--md-on-surface)'
                        : '2px solid transparent',
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 14px',
            borderRadius: 14,
            background: 'var(--md-surface-container)',
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              Let workspace members view my non-private tasks
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Optional opt-in. Even when off, members can still assign you tasks and send reminders.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Let workspace members view my non-private tasks"
            aria-checked={currentUser.shareTasksWithGroup}
            className={`m3-switch ${currentUser.shareTasksWithGroup ? 'on' : ''}`}
            onClick={() =>
              updateCurrentUserProfile({ shareTasksWithGroup: !currentUser.shareTasksWithGroup })
            }
          >
            <span className="m3-switch-thumb" />
          </button>
        </div>
      </section>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="group" size={22} style={{ color: 'var(--md-primary)' }} />
            <div>
              <h2 style={{ fontSize: 18 }}>
                Workspace Members ({allMembers.length} / {MAX_WORKSPACE_MEMBERS})
              </h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Flexible for solo, couple, household, or small team up to {MAX_WORKSPACE_MEMBERS} Google accounts
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-tonal btn-sm" onClick={copyInviteCode}>
              <Icon name="content_copy" size={15} />
              Invite: {household.inviteCode}
            </button>
            {mode === 'firebase' && (
              <button
                type="button"
                className="btn btn-outlined btn-sm"
                disabled={rotatingCode}
                title="Generate a fresh 10-character invite code and expire the previous code"
                onClick={async () => {
                  setRotatingCode(true);
                  await rotateInviteCode();
                  setRotatingCode(false);
                }}
              >
                <Icon name="refresh" size={15} />
                {rotatingCode ? 'Rotating…' : 'Rotate Code'}
              </button>
            )}
            {mode === 'firebase' ? (
              <button type="button" className="btn btn-outlined btn-sm" onClick={signOutGoogle}>
                Sign Out
              </button>
            ) : (
              <button type="button" className="btn btn-filled btn-sm" onClick={signInWithGoogle}>
                <Icon name="login" size={16} />
                {firebaseReady ? 'Sign in with Google' : 'Connect Firebase'}
              </button>
            )}
          </div>
        </div>

        {/* Member list */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {allMembers.map((member) => (
            <div
              key={member.uid}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                padding: '8px 12px',
                borderRadius: 12,
                background: 'var(--md-surface-container-low)',
                border: '1px solid var(--md-outline-variant)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 170px', minWidth: 0 }}>
                <span
                  className="avatar-circle"
                  style={{ background: member.avatarColor, flexShrink: 0 }}
                >
                  {member.initials}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 13.5,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {member.displayName} {member.uid === currentUser.uid ? '(You)' : ''}
                  </div>
                  <div
                    title={member.email}
                    style={{
                      fontSize: 12,
                      color: 'var(--md-on-surface-variant)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {member.email}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, marginLeft: 'auto' }}>
                <span className="meta-badge" style={{ whiteSpace: 'nowrap' }}>
                  <Icon name={member.shareTasksWithGroup ? 'visibility' : 'visibility_off'} size={13} />
                  {member.shareTasksWithGroup ? 'Tasks visible' : 'Tasks private'}
                </span>
                {mode === 'demo' && member.uid !== currentUser.uid && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28 }}
                    onClick={() => removeDemoMember(member.uid)}
                    aria-label={`Remove ${member.displayName}`}
                    title={`Remove ${member.displayName}`}
                  >
                    <Icon name="person_remove" size={16} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Add up to 5 members in Preview Mode */}
        {mode === 'demo' && allMembers.length < MAX_WORKSPACE_MEMBERS && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (addDemoMember(newMemberName, newMemberEmail)) {
                setNewMemberName('');
                setNewMemberEmail('');
              }
            }}
            style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
          >
            <input
              type="text"
              className="m3-input"
              style={{ flex: 1, minWidth: 140 }}
              placeholder="Add member name (e.g. Jordan)"
              value={newMemberName}
              onChange={(e) => setNewMemberName(e.target.value)}
            />
            <input
              type="email"
              className="m3-input"
              style={{ flex: 1, minWidth: 160 }}
              placeholder="Email (optional)"
              value={newMemberEmail}
              onChange={(e) => setNewMemberEmail(e.target.value)}
            />
            <button type="submit" className="btn btn-tonal">
              <Icon name="person_add" size={16} />
              Add Member
            </button>
          </form>
        )}

        {/* Join via invite code */}
        {mode === 'firebase' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const joined = await joinHouseholdByCode(joinCode);
              if (joined) {
                setJoinCode('');
              }
            }}
            style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <input
              type="text"
              className="m3-input"
              style={{ flex: '1 1 160px', minWidth: 0 }}
              placeholder="Invite code (e.g. BW-R276)"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
            />
            <button type="submit" className="btn btn-outlined" style={{ flexShrink: 0 }}>
              Join
            </button>
          </form>
        )}
      </section>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="policy" size={22} style={{ color: 'var(--md-primary)' }} />
          <div>
            <h2 style={{ fontSize: 18 }}>Privacy, Terms &amp; Account Deletion</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Review legal policies or permanently remove your account and data
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button
            type="button"
            className="btn btn-outlined btn-sm"
            onClick={() => openExternalUrl('https://bandwidth-tasks-app.web.app/privacy.html')}
          >
            <Icon name="privacy_tip" size={16} />
            Privacy Policy
          </button>
          <button
            type="button"
            className="btn btn-outlined btn-sm"
            onClick={() => openExternalUrl('https://bandwidth-tasks-app.web.app/terms.html')}
          >
            <Icon name="description" size={16} />
            Terms of Service
          </button>
        </div>

        <div
          className="m3-card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            borderColor: 'var(--md-error-container)',
            background: 'color-mix(in srgb, var(--md-error-container) 22%, var(--md-surface-container-lowest))',
          }}
        >
          <div style={{ flex: '1 1 220px' }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--md-error)' }}>
              Delete Account &amp; Data
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Permanently deletes your personal Bandwidth data, private items, Google Calendar link,
              and profile (plus your workspace if you are the sole member).
            </div>
          </div>
          <button
            type="button"
            className="btn btn-danger-text btn-sm"
            onClick={() => {
              setDeleteConfirmText('');
              setDeleteDialogOpen(true);
            }}
          >
            <Icon name="delete_forever" size={16} />
            Delete Account
          </button>
        </div>
      </section>
      </div>

      <div
        id="settings-section-bandwidth"
        data-settings-section="bandwidth"
        ref={(el) => {
          sectionRefs.current.bandwidth = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="speed" size={16} />
          <span>{currentUser.bandwidth.metricName || 'Bandwidth'}</span>
        </div>
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="speed" size={22} style={{ color: 'var(--md-primary)' }} />
          <div>
            <h2 style={{ fontSize: 18 }}>Personal {currentUser.bandwidth.metricName} Engine</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Fine-tune daily active hours, weekday capacity, multipliers, or rename the metric
            </div>
          </div>
        </div>

        <div className="grid-3">
          <div className="field-group">
            <label className="field-label">Metric Display Name</label>
            <input
              type="text"
              className="m3-input"
              value={currentUser.bandwidth.metricName}
              onChange={(e) => updateBandwidthSettings({ metricName: e.target.value })}
              placeholder="Bandwidth"
            />
          </div>
          <div className="field-group">
            <label className="field-label">Active Hours = 100% Day</label>
            <NumericDraftInput
              min={2}
              max={16}
              step={0.5}
              value={currentUser.bandwidth.dailyActiveHours}
              onCommit={(val) => updateBandwidthSettings({ dailyActiveHours: val })}
            />
          </div>
          <div className="field-group">
            <label className="field-label">Amber Warning Threshold (%)</label>
            <NumericDraftInput
              min={50}
              max={100}
              step={1}
              value={currentUser.bandwidth.warningThresholdPct}
              onCommit={(val) => updateBandwidthSettings({ warningThresholdPct: Math.round(val) })}
            />
          </div>
        </div>

        <div className="field-group">
          <label className="field-label">Default Capacity % by Day of Week</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))', gap: 8 }}>
            {WEEKDAYS.map((day, idx) => (
              <div key={day} className="m3-card" style={{ padding: 8, textAlign: 'center' }}>
                <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>{day}</div>
                <NumericDraftInput
                  min={10}
                  max={200}
                  step={5}
                  style={{ padding: '4px 6px', textAlign: 'center', fontSize: 13 }}
                  value={currentUser.bandwidth.weekdayCapacity[idx]}
                  onCommit={(val) => handleWeekdayCapChange(idx, Math.round(val))}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="field-group">
          <label className="field-label">Complexity Multipliers</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
            {(['low', 'medium', 'high', 'draining'] as ComplexityLevel[]).map((lvl) => (
              <div key={lvl} className="m3-card" style={{ padding: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                  {COMPLEXITY_META[lvl].label}
                </div>
                <NumericDraftInput
                  step={0.05}
                  min={0.25}
                  max={4}
                  style={{ padding: '5px 8px' }}
                  value={currentUser.bandwidth.complexityMultipliers[lvl]}
                  onCommit={(val) => handleMultiplierChange(lvl, val)}
                />
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>Count Google Calendar Events in Daily Load</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Automatically deduct synced calendar meetings from your daily headroom
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Count Google Calendar Events in Daily Load"
            aria-checked={currentUser.bandwidth.includeCalendarEvents}
            className={`m3-switch ${currentUser.bandwidth.includeCalendarEvents ? 'on' : ''}`}
            onClick={() =>
              updateBandwidthSettings({
                includeCalendarEvents: !currentUser.bandwidth.includeCalendarEvents,
              })
            }
          >
            <span className="m3-switch-thumb" />
          </button>
        </div>
      </section>
      </div>

      <div
        id="settings-section-appearance"
        data-settings-section="appearance"
        ref={(el) => {
          sectionRefs.current.appearance = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="palette" size={16} />
          <span>Appearance &amp; Layout</span>
        </div>
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="palette" size={22} style={{ color: 'var(--md-primary)' }} />
          <div>
            <h2 style={{ fontSize: 18 }}>Material You Theme Studio</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Powered by Google&apos;s official Material 3 HCT dynamic color palette
            </div>
          </div>
        </div>

        <div className="field-group">
          <label className="field-label">Accent Seed Color</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            {MATERIAL_YOU_PRESETS.map((preset) => {
              const active = currentUser.theme.seedColor.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() => updateThemeSettings({ seedColor: preset.hex })}
                  className={`chip ${active ? 'selected' : ''}`}
                  style={{ padding: '6px 12px' }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: preset.hex,
                      border: '1px solid rgba(0,0,0,0.15)',
                    }}
                  />
                  {preset.name}
                </button>
              );
            })}
            <label className="chip" style={{ cursor: 'pointer' }}>
              <input
                type="color"
                value={currentUser.theme.seedColor}
                onChange={(e) => updateThemeSettings({ seedColor: e.target.value })}
                style={{ width: 18, height: 18, border: 'none', padding: 0, background: 'transparent' }}
              />
              Custom
            </label>
          </div>
        </div>

        <div className="grid-2">
          <div className="field-group">
            <label className="field-label">Appearance Mode</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['system', 'light', 'dark'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`chip ${currentUser.theme.mode === m ? 'selected' : ''}`}
                  onClick={() => updateThemeSettings({ mode: m })}
                >
                  <Icon
                    name={m === 'dark' ? 'dark_mode' : m === 'light' ? 'light_mode' : 'contrast'}
                    size={15}
                  />
                  {m[0].toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Interface Density</label>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['comfortable', 'compact'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`chip ${currentUser.theme.density === d ? 'selected' : ''}`}
                  onClick={() => updateThemeSettings({ density: d })}
                >
                  <Icon name={d === 'compact' ? 'density_small' : 'density_medium'} size={15} />
                  {d[0].toUpperCase() + d.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Dashboard Customization */}
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="dashboard_customize" size={22} style={{ color: 'var(--md-primary)' }} />
          <div>
            <h2 style={{ fontSize: 18 }}>Dashboard &amp; Layout</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Choose which helpers appear on your Today view
            </div>
          </div>
        </div>

        {(
          [
            ['showCalendarEvents', 'Show Google Calendar Events Card', 'View and adjust today’s synced calendar events'],
            ['showOverdueTray', 'Show Overdue Reschedule Tray', 'Surface unfinished past tasks with 1-tap Move to Today'],
            ['showQuickAdd', 'Show Quick-Add Composer', 'Fast inline task entry bar at the top of Today'],
            ['showCompletedToday', 'Show Completed Today Section', 'Keep finished tasks visible so you can adjust actual effort'],
            [
              'autoOpenKeyboardOnNewTask',
              'Auto-open Keyboard on New Task',
              'Automatically focus the title field and bring up the keyboard when creating a new task',
            ],
            [
              'groupTasksByList',
              'Group Tasks by List (Collapsible)',
              'Organize open tasks under collapsible List headers on Today and All Open Tasks',
            ],
            [
              'manualTodaySortEnabled',
              'Allow Manual Sorting of Today’s Tasks',
              'Drag tasks above or below each other in Today and remember your custom order',
            ],
          ] as const
        ).map(([key, title, desc]) => {
          const isOn = Boolean(currentUser.dashboard[key]);
          return (
            <div
              key={key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '8px 0',
                borderBottom: '1px solid var(--md-outline-variant)',
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{title}</div>
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>{desc}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label={title}
                aria-checked={isOn}
                className={`m3-switch ${isOn ? 'on' : ''}`}
                onClick={() => updateDashboardSettings({ [key]: !isOn })}
              >
                <span className="m3-switch-thumb" />
              </button>
            </div>
          );
        })}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingTop: 6,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>Default Task Sort</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Default ordering for open tasks in Today and All Open Tasks
            </div>
          </div>
          <select
            className="m3-select"
            aria-label="Default Task Sort"
            value={currentUser.dashboard.defaultTaskSort ?? 'time_asc'}
            onChange={(e) =>
              updateDashboardSettings({ defaultTaskSort: e.target.value as ListSortMode })
            }
            style={{ width: 'auto', minWidth: 180, fontSize: 13 }}
          >
            {SORT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </section>
      </div>

      <div
        id="settings-section-notifications"
        data-settings-section="notifications"
        ref={(el) => {
          sectionRefs.current.notifications = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="notifications_active" size={16} />
          <span>Alerts &amp; Android</span>
        </div>
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="wb_sunny" size={22} style={{ color: 'var(--md-primary)' }} />
            <div>
              <h2 style={{ fontSize: 18 }}>Daily Morning Briefing</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Once-a-day recap of yesterday&apos;s performance and your upcoming tasks
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {((currentUser.morningBriefing?.mode ?? 'in_app_banner') === 'email' ||
              (currentUser.morningBriefing?.mode ?? 'in_app_banner') === 'both') && (
              <button
                type="button"
                className="btn btn-outlined btn-sm"
                disabled={sendingTestEmail}
                onClick={() => void handleSendTestBriefingEmail()}
                title="Send a test Morning Briefing email right now"
              >
                <Icon name="send" size={15} />
                {sendingTestEmail ? 'Sending…' : 'Send Test Email'}
              </button>
            )}
            {onPreviewMorningBriefing && (
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                onClick={onPreviewMorningBriefing}
              >
                <Icon name="preview" size={16} />
                Preview Briefing
              </button>
            )}
          </div>
        </div>

        <div className="field-group">
          <label className="field-label">Delivery Mode</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(
              [
                ['in_app_banner', 'In-App + Headline Banner', 'notifications_active'],
                ['email', 'Email Digest', 'mail'],
                ['both', 'In-App + Banner & Email', 'mark_email_unread'],
                ['off', 'Disabled', 'notifications_off'],
              ] as Array<[MorningBriefingMode, string, string]>
            ).map(([modeVal, label, icon]) => {
              const active = (currentUser.morningBriefing?.mode ?? 'in_app_banner') === modeVal;
              return (
                <button
                  key={modeVal}
                  type="button"
                  className={`chip ${active ? 'selected' : ''}`}
                  onClick={() => {
                    const prevMode = currentUser.morningBriefing?.mode ?? 'in_app_banner';
                    if (
                      isNativeAndroid() &&
                      prevMode === 'off' &&
                      (modeVal === 'in_app_banner' || modeVal === 'both')
                    ) {
                      try {
                        localStorage.removeItem(`bw_briefing_perm_asked_${currentUser.uid}`);
                      } catch {
                        // Ignore storage errors
                      }
                    }
                    updateMorningBriefingSettings({
                      mode: modeVal,
                      timezone: getLocalTimezone(),
                    });
                  }}
                >
                  <Icon name={icon} size={15} />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {(currentUser.morningBriefing?.mode ?? 'in_app_banner') !== 'off' && (
          <div className="grid-2">
            <div className="field-group">
              <label className="field-label">Briefing Time (Local)</label>
              <input
                type="time"
                className="m3-input"
                value={currentUser.morningBriefing?.time || '09:00'}
                onChange={(e) =>
                  updateMorningBriefingSettings({
                    time: e.target.value || '09:00',
                    timezone: getLocalTimezone(),
                  })
                }
              />
              <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                Timezone: {currentUser.morningBriefing?.timezone || getLocalTimezone()}
              </div>
            </div>

            {((currentUser.morningBriefing?.mode ?? 'in_app_banner') === 'email' ||
              (currentUser.morningBriefing?.mode ?? 'in_app_banner') === 'both') && (() => {
              const authUser = mode === 'firebase' ? getFirebaseAuth()?.currentUser : null;
              const displayEmail =
                authUser?.email || currentUser.email || 'Signed-in Google account email';
              const isUnverified = Boolean(authUser && !authUser.emailVerified);
              return (
                <div className="field-group">
                  <label className="field-label">Email Recipient</label>
                  <input
                    type="email"
                    className="m3-input"
                    readOnly
                    aria-readonly="true"
                    value={displayEmail}
                    style={{ opacity: 0.85, cursor: 'default' }}
                  />
                  {isUnverified ? (
                    <div style={{ fontSize: 11.5, color: 'var(--md-error)' }}>
                      Your sign-in email is not verified, so briefing emails cannot be delivered until it is verified.
                    </div>
                  ) : (
                    <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                      Briefing emails are sent exclusively to your verified Google account email.
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </section>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Native Android Home-Screen Widget & Persistent Quick-Add Notification */}
        <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icon name="widgets" size={18} style={{ color: 'var(--md-primary)' }} />
            Android Home-Screen Widget &amp; Quick-Add Bar
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Main Widget Display List</div>
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                  Choose whether your home-screen widget shows Today or a specific List (tapping the widget opens that view)
                </div>
              </div>
              <select
                aria-label="Main Widget Display List"
                className="m3-select"
                style={{ width: 'auto', minWidth: 180 }}
                value={currentUser.dashboard.widgetListId || ''}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  updateDashboardSettings({ widgetListId: nextId });
                  const chosen = nextId ? visibleLists.find((l) => l.id === nextId) : null;
                  pushToast(
                    chosen
                      ? `Main widget set to "${chosen.name}"`
                      : 'Main widget set to Today'
                  );
                }}
              >
                <option value="">Today (Default)</option>
                {visibleLists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                    {list.isPrivate ? ' (Private)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingTop: 6,
              borderTop: '1px solid var(--md-outline-variant)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>Widget Background Opacity</span>
              <strong>{widgetAlpha}%</strong>
            </div>
            <input
              type="range"
              aria-label="Widget Background Opacity"
              min={25}
              max={100}
              step={1}
              value={widgetAlpha}
              disabled={!nativeAndroid}
              onChange={(e) => handleWidgetAlphaChange(Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              {nativeAndroid
                ? 'Updates your Android home-screen Bandwidth widget transparency immediately.'
                : 'Available inside the Android APK app (long-press your Android home screen → Widgets → Bandwidth Today).'}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              paddingTop: 4,
              borderTop: '1px solid var(--md-outline-variant)',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Persistent Quick-Add Notification</div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Pin a silent "+ Task" / "+ Note" bar in your Android notification shade
              </div>
            </div>
            <button
              type="button"
              className={`btn btn-sm ${quickAddNotif ? 'btn-filled' : 'btn-tonal'}`}
              disabled={!nativeAndroid}
              onClick={handleToggleQuickAddNotif}
            >
              {quickAddNotif ? 'Pinned On' : 'Pin Bar'}
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              paddingTop: 8,
              borderTop: '1px solid var(--md-outline-variant)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Bandwidth Voice Launcher</div>
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                  Adds a &ldquo;Bandwidth Voice&rdquo; icon in your Android app drawer for 1-tap or
                  &ldquo;Hey Google, open Bandwidth Voice&rdquo; capture
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${voiceLauncherEnabled ? 'btn-filled' : 'btn-tonal'}`}
                disabled={!nativeAndroid}
                aria-pressed={voiceLauncherEnabled}
                onClick={handleToggleVoiceLauncher}
              >
                {voiceLauncherEnabled ? 'Enabled' : 'Enable'}
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>After Speaking a Task</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(
                  [
                    { id: 'review', label: 'Review first' },
                    { id: 'keyword', label: 'Say "save"' },
                    { id: 'auto', label: 'Auto-save' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`btn btn-sm ${voiceSaveMode === opt.id ? 'btn-filled' : 'btn-tonal'}`}
                    disabled={!nativeAndroid}
                    aria-pressed={voiceSaveMode === opt.id}
                    onClick={() => handleVoiceSaveModeChange(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                {voiceSaveMode === 'keyword'
                  ? 'End your sentence with "save" (e.g. "Buy milk tomorrow 15m save") to save and close automatically; otherwise opens Quick-Add for review.'
                  : voiceSaveMode === 'auto'
                    ? 'Parses your spoken task, saves it immediately, and returns to your previous screen.'
                    : 'Opens the task editor pre-filled with your spoken details so you can review before saving.'}
              </div>
            </div>

            {nativeAndroid && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-tonal btn-sm"
                  onClick={handleTestVoiceCapture}
                >
                  <Icon name="mic" size={16} />
                  Test Mic
                </button>
                <button
                  type="button"
                  className="btn btn-tonal btn-sm"
                  onClick={handlePinVoiceShortcut}
                >
                  <Icon name="add_to_home_screen" size={16} />
                  Pin to Home Screen
                </button>
              </div>
            )}
          </div>

          {(!nativeAndroid || selfUpdateSupported) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingTop: 4,
                borderTop: '1px solid var(--md-outline-variant)',
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>App Updates</div>
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                  Current build: <code>{getCurrentBuildId()}</code> · Auto-checks on launch
                </div>
              </div>
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                disabled={checkingUpdate}
                onClick={handleCheckUpdates}
              >
                <Icon name="system_update" size={16} />
                {checkingUpdate ? 'Checking…' : 'Check Now'}
              </button>
            </div>
          )}
        </div>

        {/* Push Notifications */}
        <div
          className="m3-card"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Cross-Device Push Reminders</div>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Receive alerts on Android, Windows, and Web when a scheduled task reminder triggers
            </div>
          </div>
          <button type="button" className="btn btn-tonal btn-sm" onClick={enableNotifications}>
            <Icon name="notifications_active" size={16} />
            {currentUser.notificationsEnabled ? 'Test / Refresh Push' : 'Enable Notifications'}
          </button>
        </div>
      </section>
      </div>

      <div
        id="settings-section-calendar"
        data-settings-section="calendar"
        ref={(el) => {
          sectionRefs.current.calendar = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="calendar_month" size={16} />
          <span>Calendar Sync</span>
        </div>
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Google Calendar 2-Way Sync */}
        <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="calendar_month" size={18} style={{ color: 'var(--md-primary)' }} />
                Google Calendar 2-Way Sync
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                {mode === 'demo'
                  ? 'Sign in with Google to connect your Google Calendar and import meetings into daily capacity.'
                  : currentUser.calendarBackendConnected
                    ? `Connected · Automatic 2-way & real-time sync${lastCalendarSyncAt ? ` · Last synced ${new Date(lastCalendarSyncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`
                    : calendarConnected
                      ? `Connected (session)${lastCalendarSyncAt ? ` · Last synced ${new Date(lastCalendarSyncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`
                      : currentUser.calendarSyncEnabled
                        ? 'Reconnect to refresh your Google Calendar connection.'
                        : 'Pull Google Calendar meetings into daily Bandwidth and sync tasks automatically.'}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {mode === 'firebase' && (calendarConnected || currentUser.calendarSyncEnabled) ? (
                <>
                  <button
                    type="button"
                    className="btn btn-filled btn-sm"
                    disabled={calendarSyncing}
                    onClick={() =>
                      void (
                        currentUser.calendarBackendConnected
                          ? syncGoogleCalendarNow(true)
                          : connectGoogleCalendar()
                      )
                    }
                  >
                    <Icon name="sync" size={16} />
                    {calendarSyncing
                      ? 'Syncing…'
                      : currentUser.calendarBackendConnected
                        ? 'Sync Now'
                        : calendarConnected
                          ? 'Upgrade to 24/7 Sync'
                          : 'Reconnect & Sync'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outlined btn-sm"
                    disabled={calendarSyncing}
                    onClick={disconnectGoogleCalendar}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-tonal btn-sm"
                  disabled={calendarSyncing || mode === 'demo'}
                  onClick={() => void connectGoogleCalendar()}
                >
                  <Icon name="event_available" size={16} />
                  {calendarSyncing ? 'Connecting…' : 'Connect Google Calendar'}
                </button>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 8,
              borderTop: '1px solid var(--md-outline-variant)',
              opacity:
                mode === 'demo' ||
                (!calendarConnected &&
                  !currentUser.calendarSyncEnabled &&
                  !(currentUser.icsCalendarFeeds || []).some((f) => f.enabled))
                  ? 0.6
                  : 1,
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Auto-sync on app start</div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Immediately refresh connected calendars when opening the app (in addition to automatic 15-min background sync)
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Auto-sync calendars on app start"
              aria-checked={Boolean(currentUser.calendarAutoSyncOnStart)}
              disabled={
                mode === 'demo' ||
                (!calendarConnected &&
                  !currentUser.calendarSyncEnabled &&
                  !(currentUser.icsCalendarFeeds || []).some((f) => f.enabled))
              }
              className={`m3-switch ${currentUser.calendarAutoSyncOnStart ? 'on' : ''}`}
              onClick={() =>
                updateCurrentUserProfile({
                  calendarAutoSyncOnStart: !currentUser.calendarAutoSyncOnStart,
                })
              }
            >
              <span className="m3-switch-thumb" />
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              paddingTop: 8,
              borderTop: '1px solid var(--md-outline-variant)',
              opacity: mode === 'demo' || (!calendarConnected && !currentUser.calendarSyncEnabled) ? 0.6 : 1,
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Push Tasks to Google Calendar</div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                {currentUser.calendarTaskPushMode === 'manual'
                  ? 'Only push a task when you tap "Add to Cal" on that task (linked tasks stay synced)'
                  : 'Automatically push scheduled tasks when created or assigned a date'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`chip ${currentUser.calendarTaskPushMode !== 'manual' ? 'selected' : ''}`}
                disabled={mode === 'demo' || (!calendarConnected && !currentUser.calendarSyncEnabled)}
                onClick={() => updateCurrentUserProfile({ calendarTaskPushMode: 'auto' })}
              >
                Automatic
              </button>
              <button
                type="button"
                className={`chip ${currentUser.calendarTaskPushMode === 'manual' ? 'selected' : ''}`}
                disabled={mode === 'demo' || (!calendarConnected && !currentUser.calendarSyncEnabled)}
                onClick={() => updateCurrentUserProfile({ calendarTaskPushMode: 'manual' })}
              >
                Button per task
              </button>
            </div>
          </div>

          {/* Multi-Calendar Picker (shown when connected via server-side Blaze sync) */}
          {mode === 'firebase' && currentUser.calendarBackendConnected && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                paddingTop: 8,
                borderTop: '1px solid var(--md-outline-variant)',
              }}
            >
              {Array.isArray(currentUser.availableCalendars) &&
              currentUser.availableCalendars.length > 0 ? (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                          Calendars to Import into Bandwidth
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                          Tap a calendar to toggle it (auto-saves &amp; syncs immediately). Imported events appear in{' '}
                          <strong>Today → Google Calendar Events Today</strong>.
                        </div>
                      </div>
                      {calendarSyncing && (
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--md-primary)' }}>
                          Saving &amp; syncing…
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {currentUser.availableCalendars.map((cal) => {
                        const selectedIds =
                          currentUser.selectedCalendarIds && currentUser.selectedCalendarIds.length > 0
                            ? currentUser.selectedCalendarIds
                            : ['primary'];
                        const isSelected = selectedIds.includes(cal.id);
                        const toggleCal = () => {
                          const next = isSelected
                            ? selectedIds.filter((id) => id !== cal.id)
                            : [...selectedIds, cal.id];
                          if (next.length === 0) {
                            pushToast('Keep at least one calendar selected');
                            return;
                          }
                          void updateSelectedCalendars(next);
                        };
                        return (
                          <button
                            key={cal.id}
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            disabled={calendarSyncing}
                            onClick={toggleCal}
                            className={`chip ${isSelected ? 'selected' : ''}`}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '6px 10px',
                            }}
                          >
                            {isSelected && <Icon name="check" size={14} />}
                            <span
                              style={{
                                width: 10,
                                height: 10,
                                borderRadius: '50%',
                                background: cal.backgroundColor || 'var(--md-primary)',
                                flexShrink: 0,
                              }}
                            />
                            <span>{cal.summary}</span>
                            {cal.primary && (
                              <span style={{ fontSize: 10.5, opacity: 0.75 }}>(Primary)</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Destination calendar for synced Bandwidth tasks */}
                  {(() => {
                    const writableCalendars = currentUser.availableCalendars.filter(
                      (c) => c.primary || c.accessRole === 'owner' || c.accessRole === 'writer'
                    );
                    if (writableCalendars.length === 0) return null;
                    const activeTaskCal = currentUser.taskCalendarId || 'primary';
                    return (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 10,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            Calendar for Synced Tasks
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                            Choose which calendar receives your scheduled tasks (completed tasks get a ✓ prefix)
                          </div>
                        </div>
                        <select
                          aria-label="Calendar for Synced Tasks"
                          className="m3-select"
                          style={{ width: 'auto', minWidth: 180 }}
                          disabled={calendarSyncing}
                          value={activeTaskCal}
                          onChange={(e) => void updateTaskCalendarId(e.target.value)}
                        >
                          {writableCalendars.map((cal) => (
                            <option key={cal.id} value={cal.id}>
                              {cal.summary}
                              {cal.primary ? ' (Primary)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}
                </>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                    Tap Sync Now to load your Google Calendars (Main, shared calendars, etc.).
                  </div>
                  <button
                    type="button"
                    className="btn btn-tonal btn-sm"
                    disabled={calendarSyncing}
                    onClick={() => void syncGoogleCalendarNow(true)}
                  >
                    Load Calendars
                  </button>
                </div>
              )}
            </div>
          )}

          <p style={{ margin: 0, fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
            Optional power-user background bridge (<code>functions/src/index.ts</code> +{' '}
            <code>integrations/apps-script/Code.gs</code>) is also available for 24/7 Apps Script sync &amp; Gmail
            add-on support.
          </p>
        </div>

        {/* Apple Calendar & External .ics / webcal:// Feeds */}
        <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="rss_feed" size={18} style={{ color: 'var(--md-tertiary)' }} />
                Apple Calendar &amp; External .ics Feeds
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                Pull read-only appointments from Apple iCloud, Outlook, or any <code>webcal://</code> / <code>.ics</code>{' '}
                link into daily Bandwidth (auto-refreshes every 15 min).
              </div>
            </div>
            {mode === 'firebase' && (currentUser.icsCalendarFeeds || []).some((f) => f.enabled) && (
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                disabled={calendarSyncing}
                onClick={() => void syncIcsFeedsNow(true)}
              >
                <Icon name="sync" size={16} />
                {calendarSyncing ? 'Syncing…' : 'Sync Feeds'}
              </button>
            )}
          </div>

          <div
            style={{
              fontSize: 12,
              color: 'var(--md-on-surface-variant)',
              padding: '8px 10px',
              borderRadius: 10,
              background: 'var(--md-surface-container)',
            }}
          >
            <strong>Apple Calendar setup:</strong> Open Apple Calendar → tap <strong>(i)</strong> next to a calendar →
            toggle on <strong>Public Calendar</strong> → tap <strong>Share Link</strong> → paste below. Your link is
            stored server-side and never shared with other workspace members.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!icsFeedUrl.trim()) {
                pushToast('Paste a webcal:// or https:// .ics calendar link first');
                return;
              }
              const ok = await addIcsCalendarFeed(icsFeedUrl.trim(), icsFeedName.trim() || undefined);
              if (ok) {
                setIcsFeedUrl('');
                setIcsFeedName('');
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                className="m3-input"
                aria-label="Calendar feed name"
                placeholder="Label (optional, e.g. Apple Family)"
                value={icsFeedName}
                onChange={(e) => setIcsFeedName(e.target.value)}
                disabled={mode === 'demo' || calendarSyncing}
                style={{ flex: '1 1 160px' }}
              />
              <input
                type="text"
                className="m3-input"
                aria-label="Calendar feed URL"
                placeholder="webcal://p123-caldav.icloud.com/published/..."
                value={icsFeedUrl}
                onChange={(e) => setIcsFeedUrl(e.target.value)}
                disabled={mode === 'demo' || calendarSyncing}
                style={{ flex: '2 1 240px' }}
              />
              <button
                type="submit"
                className="btn btn-filled btn-sm"
                disabled={mode === 'demo' || calendarSyncing || !icsFeedUrl.trim()}
              >
                <Icon name="add_link" size={16} />
                {calendarSyncing ? 'Adding…' : 'Add & Sync'}
              </button>
            </div>
          </form>

          {Array.isArray(currentUser.icsCalendarFeeds) && currentUser.icsCalendarFeeds.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {currentUser.icsCalendarFeeds.map((feed) => (
                <div
                  key={feed.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--md-surface-container-lowest)',
                    border: '1px solid var(--md-outline-variant)',
                    opacity: feed.enabled ? 1 : 0.65,
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{feed.name}</span>
                      {feed.lastError && (
                        <span
                          className="meta-badge"
                          style={{
                            background: 'var(--md-error-container)',
                            color: 'var(--md-on-error-container)',
                          }}
                        >
                          Sync error
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                      {feed.host}
                      {feed.lastSyncedAt
                        ? ` · Synced ${new Date(feed.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                        : ''}
                    </div>
                    {feed.lastError && (
                      <div style={{ fontSize: 11.5, color: 'var(--md-error)', marginTop: 2 }}>
                        {feed.lastError}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      role="switch"
                      aria-label={`Toggle ${feed.name} feed`}
                      aria-checked={feed.enabled}
                      disabled={calendarSyncing}
                      className={`m3-switch ${feed.enabled ? 'on' : ''}`}
                      onClick={() => void toggleIcsCalendarFeed(feed.id, !feed.enabled)}
                    >
                      <span className="m3-switch-thumb" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${feed.name} feed`}
                      disabled={calendarSyncing}
                      onClick={() => void removeIcsCalendarFeed(feed.id)}
                      title={`Remove ${feed.name}`}
                    >
                      <Icon name="delete_outline" size={18} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      </div>

      <div
        id="settings-section-data"
        data-settings-section="data"
        ref={(el) => {
          sectionRefs.current.data = el;
        }}
        className="settings-section-group"
      >
        <div className="settings-section-heading">
          <Icon name="upload_file" size={16} />
          <span>Import &amp; Data</span>
        </div>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="cloud_sync" size={22} style={{ color: 'var(--md-primary)' }} />
            <div>
              <h2 style={{ fontSize: 18 }}>Google Drive Snapshot (for Gemini)</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Keep a read-only <code>Bandwidth Snapshot.txt</code> file in your Google Drive so Gemini can read your tasks, notes, and {currentUser.bandwidth.metricName} via <code>@Google Drive</code> or a Gem
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {driveConnected ? (
              <>
                <button
                  type="button"
                  className="btn btn-filled btn-sm"
                  disabled={driveSyncing || mode === 'demo'}
                  onClick={() => void syncGoogleDriveNow()}
                >
                  <Icon name="sync" size={16} />
                  {driveSyncing ? 'Syncing…' : 'Sync Now'}
                </button>
                {currentUser.driveSnapshotWebViewLink && (
                  <button
                    type="button"
                    className="btn btn-outlined btn-sm"
                    onClick={() => void openExternalUrl(currentUser.driveSnapshotWebViewLink!)}
                  >
                    <Icon name="open_in_new" size={16} />
                    Open in Drive
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger-text btn-sm"
                  disabled={driveSyncing}
                  onClick={() => void disconnectGoogleDrive()}
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-filled btn-sm"
                disabled={driveSyncing || mode === 'demo'}
                onClick={() => void connectGoogleDrive()}
              >
                <Icon name="add_to_drive" size={16} />
                {driveSyncing ? 'Connecting…' : 'Connect Google Drive'}
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span
            className="meta-badge"
            style={
              driveConnected
                ? {
                    background: 'var(--md-success-container)',
                    color: 'var(--md-on-success-container)',
                  }
                : undefined
            }
          >
            {driveConnected ? 'Connected' : 'Not Connected'}
          </span>
          {driveConnected && (
            <span className="meta-badge">
              {currentUser.driveSnapshotFileName || 'Bandwidth Snapshot.txt'}
            </span>
          )}
          {driveConnected && lastDriveSyncAt && (
            <span className="meta-badge">
              Last synced{' '}
              {new Date(lastDriveSyncAt).toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
          )}
          {mode === 'demo' && (
            <span className="meta-badge">Sign in with Google to enable Drive sync</span>
          )}
        </div>

        {currentUser.driveSyncError && (
          <div className="bw-banner error">
            Last Drive sync failed: {currentUser.driveSyncError}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                Auto-sync after changes (~15 min delay)
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Automatically pushes updates to Drive ~15 minutes after you check off or edit tasks/notes, plus a daily morning refresh
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Auto-sync Google Drive snapshot after changes"
              aria-checked={currentUser.driveAutoSyncEnabled !== false}
              disabled={driveSyncing}
              className={`m3-switch ${currentUser.driveAutoSyncEnabled !== false ? 'on' : ''}`}
              onClick={() =>
                void updateGoogleDriveSettings({
                  autoSyncEnabled: !(currentUser.driveAutoSyncEnabled !== false),
                })
              }
            >
              <span className="m3-switch-thumb" />
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Include Notes in snapshot</div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Includes note text, checklists, and non-sensitive custom fields (secret/masked fields are always redacted)
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Include Notes in Google Drive snapshot"
              aria-checked={currentUser.driveIncludeNotes !== false}
              disabled={driveSyncing}
              className={`m3-switch ${currentUser.driveIncludeNotes !== false ? 'on' : ''}`}
              onClick={() =>
                void updateGoogleDriveSettings({
                  includeNotes: !(currentUser.driveIncludeNotes !== false),
                })
              }
            >
              <span className="m3-switch-thumb" />
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                Include Private tasks &amp; notes
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Off by default. Only your own Private items are ever included — never another workspace member&apos;s
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Include Private tasks and notes in Google Drive snapshot"
              aria-checked={Boolean(currentUser.driveIncludePrivate)}
              disabled={driveSyncing}
              className={`m3-switch ${currentUser.driveIncludePrivate ? 'on' : ''}`}
              onClick={() =>
                void updateGoogleDriveSettings({
                  includePrivate: !currentUser.driveIncludePrivate,
                })
              }
            >
              <span className="m3-switch-thumb" />
            </button>
          </div>
        </div>

        <div
          style={{
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--md-surface-container-lowest)',
            border: '1px solid var(--md-outline-variant)',
            fontSize: 12.5,
            color: 'var(--md-on-surface-variant)',
            lineHeight: 1.5,
          }}
        >
          <strong>How to use with Gemini:</strong> In Gemini (web or mobile), ask{' '}
          <em>&ldquo;@Google Drive check my Bandwidth Snapshot.txt — what should I focus on today?&rdquo;</em>{' '}
          or attach <code>Bandwidth Snapshot.txt</code> from Drive to a <strong>Gemini Gem</strong>.
          Bandwidth uses the limited <code>drive.file</code> scope (it can only access this single file, never your other Drive files), and secret/masked note fields are always replaced with <code>[REDACTED]</code>.
        </div>
      </section>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="download" size={22} style={{ color: 'var(--md-primary)' }} />
            <div>
              <h2 style={{ fontSize: 18 }}>Export Workspace Data (CSV)</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Download all your visible tasks, notes, subtasks, custom fields, lists, and tags in a single CSV spreadsheet
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-filled btn-sm"
            disabled={exportingCsv}
            onClick={() => void handleExportCsv()}
          >
            <Icon name="file_download" size={16} />
            {exportingCsv ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="meta-badge">{visibleTasks.length} tasks</span>
          <span className="meta-badge">{visibleNotes.length} notes</span>
          <span className="meta-badge">{visibleLists.length} lists</span>
          <span className="meta-badge">{tags.length} tags</span>
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={exportIncludeCompleted}
            onChange={(e) => setExportIncludeCompleted(e.target.checked)}
          />
          Include completed tasks in export
        </label>
      </section>

      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="upload_file" size={22} style={{ color: 'var(--md-primary)' }} />
            <div>
              <h2 style={{ fontSize: 18 }}>Import Tasks from CSV</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Import tasks &amp; notes from TickTick, Todoist, Microsoft To Do, Google Tasks, Asana, Trello, Bandwidth, or any CSV with matching columns
              </div>
            </div>
          </div>
          <label className="btn btn-filled btn-sm" style={{ cursor: 'pointer' }}>
            <Icon name="folder_open" size={16} />
            Choose CSV File
            <input type="file" accept=".csv,text/csv" onChange={handleTickTickFile} style={{ display: 'none' }} />
          </label>
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeCompleted}
              onChange={(e) => setIncludeCompleted(e.target.checked)}
            />
            Include completed tasks
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mapPriority}
              onChange={(e) => setMapPriority(e.target.checked)}
            />
            Map Priority → Complexity
          </label>
        </div>

        {tickTickPreview && (
          <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                Preview: {tickTickFileName}
              </div>
              {tickTickPreview.detectedSource && (
                <span className="meta-badge">Detected: {tickTickPreview.detectedSource}</span>
              )}
            </div>
            {tickTickPreview.warnings.length > 0 ? (
              <div className="bw-banner error">{tickTickPreview.warnings[0]}</div>
            ) : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <span className="meta-badge">{tickTickPreview.tasks.length} tasks</span>
                  <span className="meta-badge">{tickTickPreview.notes.length} notes</span>
                  <span className="meta-badge">{tickTickPreview.listNames.length} lists</span>
                  <span className="meta-badge">{tickTickPreview.tagNames.length} tags</span>
                  {tickTickPreview.skippedCompletedCount > 0 && (
                    <span className="meta-badge">
                      {tickTickPreview.skippedCompletedCount} completed skipped
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => {
                      setTickTickCsvText('');
                      setTickTickFileName('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-filled btn-sm"
                    onClick={runTickTickImport}
                    disabled={tickTickPreview.tasks.length === 0 && tickTickPreview.notes.length === 0}
                  >
                    <Icon name="download_done" size={16} />
                    Import into Workspace
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {importSummaryMsg && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 12,
              background: 'var(--md-success-container)',
              color: 'var(--md-on-success-container)',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {importSummaryMsg}
          </div>
        )}
      </section>

      {mode === 'demo' && (
        <section className="m3-card elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Reset Preview Data</div>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Restore the local demo workspace to its original sample tasks and notes
            </div>
          </div>
          <button type="button" className="btn btn-danger-text btn-sm" onClick={resetDemoData}>
            <Icon name="restart_alt" size={16} />
            Reset Demo Sample Data
          </button>
        </section>
      )}
      </div>

      {deleteDialogOpen && (
        <ModalDialog
          onClose={() => {
            if (!deletingAccount) setDeleteDialogOpen(false);
          }}
          ariaLabel="Delete Account and Data"
        >
          <div className="dialog-header">
            <h2 style={{ fontSize: 18, color: 'var(--md-error)' }}>Delete Account &amp; Data?</h2>
            <button
              type="button"
              className="icon-btn"
              disabled={deletingAccount}
              onClick={() => setDeleteDialogOpen(false)}
              aria-label="Close"
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog-body">
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
              This action is <strong>permanent and cannot be undone</strong>. It will delete your
              personal Bandwidth history, calendar overrides, private tasks/lists/notes, Google
              Calendar connection, and account login.
            </p>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--md-on-surface-variant)', lineHeight: 1.5 }}>
              {allMembers.length <= 1
                ? 'Because you are the only member of this workspace, all tasks, notes, lists, and tags in the workspace will also be deleted.'
                : 'Shared workspace items will remain available for other members, and open shared tasks assigned to you will be reassigned to another member.'}
            </p>
            <div className="field-group" style={{ marginTop: 4 }}>
              <label className="field-label" htmlFor="delete-account-confirm-input">
                Type <strong>DELETE</strong> to confirm
              </label>
              <input
                id="delete-account-confirm-input"
                type="text"
                className="m3-input"
                placeholder="DELETE"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                disabled={deletingAccount}
                autoComplete="off"
              />
            </div>
          </div>
          <div className="dialog-footer">
            <button
              type="button"
              className="btn btn-outlined btn-sm"
              disabled={deletingAccount || exportingCsv}
              onClick={() => void handleExportCsv()}
            >
              <Icon name="file_download" size={16} />
              Export CSV First
            </button>
            <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
              <button
                type="button"
                className="btn btn-text btn-sm"
                disabled={deletingAccount}
                onClick={() => setDeleteDialogOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-filled btn-sm"
                style={{ background: 'var(--md-error)', color: 'var(--md-on-error)' }}
                disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                onClick={async () => {
                  setDeletingAccount(true);
                  const res = await deleteMyAccount();
                  setDeletingAccount(false);
                  if (res.ok) {
                    setDeleteDialogOpen(false);
                  }
                }}
              >
                {deletingAccount ? 'Deleting…' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
