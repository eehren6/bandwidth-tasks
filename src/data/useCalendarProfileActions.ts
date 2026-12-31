import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { arrayUnion, doc, setDoc } from 'firebase/firestore';
import {
  BandwidthSettings,
  ComplexityLevel,
  DailyCapacityOverride,
  DashboardSettings,
  MorningBriefingSettings,
  ThemeSettings,
  UserProfile,
} from '../types/models';
import { deriveInitials, HouseholdStateSnapshot } from './seedData';
import { getFirebaseDb } from '../lib/firebase';
import { isNativeAndroid, openExternalUrl } from '../lib/androidBridge';
import { registerPushToken, showLocalBrowserNotification } from '../lib/notifications';
import {
  addServerIcsCalendarFeed,
  clearStoredCalendarToken,
  disconnectServerGoogleCalendar,
  getBrowserTimeZone,
  pushSingleTaskToServerCalendar,
  removeServerIcsCalendarFeed,
  startServerGoogleCalendarOAuth,
  syncServerGoogleCalendar,
  syncServerIcsCalendarFeeds,
  toggleServerIcsCalendarFeed,
} from '../lib/googleCalendar';
import {
  disconnectServerGoogleDrive,
  type DriveSyncOptionsPatch,
  startServerGoogleDriveOAuth,
  syncServerGoogleDriveSnapshot,
  updateServerGoogleDriveSyncSettings,
} from '../lib/googleDrive';
import { captureAppError } from '../lib/monitoring';
import { flattenNestedPatch } from './storeHelpers';

export interface UseCalendarProfileActionsArgs {
  isLiveFirebase: boolean;
  firebaseUser: FirebaseUser | null;
  tasksHydrated: boolean;
  currentUser: UserProfile;
  activeHouseholdId: string;
  calendarTokenVersion: number;
  setCalendarTokenVersion: React.Dispatch<React.SetStateAction<number>>;
  snapshotRef: React.MutableRefObject<HouseholdStateSnapshot>;
  setSnapshot: React.Dispatch<React.SetStateAction<HouseholdStateSnapshot>>;
  syncDoc: (colName: string, docId: string, data: unknown) => Promise<boolean>;
  patchDoc: (colName: string, docId: string, patch: Record<string, unknown>) => Promise<boolean>;
  removeDoc: (colName: string, docId: string) => Promise<boolean>;
  pushToast: (message: string, undoLabel?: string, onUndo?: () => void) => void;
}

export function useCalendarProfileActions({
  isLiveFirebase,
  firebaseUser,
  tasksHydrated,
  currentUser,
  activeHouseholdId,
  calendarTokenVersion,
  setCalendarTokenVersion,
  snapshotRef,
  setSnapshot,
  syncDoc,
  patchDoc,
  removeDoc,
  pushToast,
}: UseCalendarProfileActionsArgs) {
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [lastCalendarSyncAt, setLastCalendarSyncAt] = useState<string | null>(null);
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [lastDriveSyncAt, setLastDriveSyncAt] = useState<string | null>(null);

  const calendarConnected = useMemo(() => {
    void calendarTokenVersion;
    return isLiveFirebase && Boolean(currentUser.calendarBackendConnected);
  }, [calendarTokenVersion, isLiveFirebase, currentUser.calendarBackendConnected]);

  const effectiveLastCalendarSyncAt = lastCalendarSyncAt || currentUser.lastCalendarSyncAt || null;

  const driveConnected = useMemo(
    () => isLiveFirebase && Boolean(currentUser.driveBackendConnected),
    [isLiveFirebase, currentUser.driveBackendConnected]
  );

  const effectiveLastDriveSyncAt = lastDriveSyncAt || currentUser.lastDriveSyncAt || null;

  const syncGoogleCalendarNow = useCallback(
    async (interactive = false): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) {
        pushToast('Sign in with Google first to sync Google Calendar');
        return false;
      }
      if (!currentUser.calendarBackendConnected) {
        if (interactive) {
          pushToast('Connect Google Calendar in Settings first');
        }
        return false;
      }
      setCalendarSyncing(true);
      try {
        const serverRes = await syncServerGoogleCalendar(getBrowserTimeZone());
        setLastCalendarSyncAt(serverRes.lastSyncedAt || new Date().toISOString());
        if (interactive) {
          pushToast(
            `Calendar synced (${serverRes.externalCount} events, ${serverRes.pushedCount} pushed, ${serverRes.pulledCount} updated)`
          );
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Calendar sync failed';
        if (msg.includes('CALENDAR_NOT_CONNECTED')) {
          if (interactive) {
            pushToast('Google Calendar disconnected — tap Connect to authorize again');
          }
          return false;
        }
        captureAppError(err, { area: 'calendar_sync' });
        if (interactive) {
          pushToast(msg);
        }
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser.calendarBackendConnected, pushToast]
  );

  const connectGoogleCalendar = useCallback(async (): Promise<boolean> => {
    if (!isLiveFirebase || !firebaseUser) {
      pushToast('Sign in with Google first to connect Google Calendar');
      return false;
    }
    setCalendarSyncing(true);
    try {
      try {
        let bindHash: string | undefined;
        if (
          !isNativeAndroid() &&
          typeof window !== 'undefined' &&
          typeof document !== 'undefined' &&
          window.crypto?.getRandomValues &&
          window.crypto?.subtle
        ) {
          const bytes = new Uint8Array(16);
          window.crypto.getRandomValues(bytes);
          const bindToken = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
          const digest = await window.crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(bindToken)
          );
          bindHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
          const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
          document.cookie = `bw_gcal_oauth=${bindToken}; Path=/api/gcal-oauth-callback; Max-Age=600; SameSite=Lax${secureFlag}`;
        }

        const authUrl = await startServerGoogleCalendarOAuth(getBrowserTimeZone(), bindHash);
        if (isNativeAndroid()) {
          await openExternalUrl(authUrl);
          pushToast('Finish connecting in your browser, then return to Bandwidth');
          return true;
        }

        const popup = window.open(
          authUrl,
          'bandwidth_gcal_oauth',
          'width=520,height=680,menubar=no,toolbar=no,status=no'
        );
        if (!popup) {
          window.location.href = authUrl;
          return true;
        }

        await new Promise<void>((resolve) => {
          let settled = false;
          const cleanup = () => {
            if (settled) return;
            settled = true;
            window.removeEventListener('message', onMsg);
            window.clearInterval(pollTimer);
            resolve();
          };
          const onMsg = (ev: MessageEvent) => {
            if (ev.origin !== window.location.origin) return;
            if (ev.data && typeof ev.data === 'object' && ev.data.type === 'BANDWIDTH_GCAL_OAUTH_DONE') {
              if (ev.data.success) {
                pushToast('Google Calendar connected with automatic 2-way sync!');
              }
              cleanup();
            }
          };
          window.addEventListener('message', onMsg);
          const pollTimer = window.setInterval(() => {
            if (popup.closed) cleanup();
          }, 500);
        });
        return true;
      } catch (err) {
        captureAppError(err, { area: 'calendar_connect' });
        const msg = err instanceof Error ? err.message : 'Could not connect Google Calendar';
        pushToast(msg);
        return false;
      }
    } finally {
      setCalendarSyncing(false);
    }
  }, [isLiveFirebase, firebaseUser, pushToast]);

  const disconnectGoogleCalendar = useCallback(() => {
    clearStoredCalendarToken();
    setCalendarTokenVersion((v) => v + 1);
    const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
    const updatedProfile = {
      ...existingProfile,
      calendarSyncEnabled: false,
      calendarBackendConnected: false,
    };
    setSnapshot((prev) => ({
      ...prev,
      users: { ...prev.users, [currentUser.uid]: updatedProfile },
      calendarEvents: prev.calendarEvents.filter(
        (ev) => !(ev.uid === currentUser.uid && ev.source !== 'ics')
      ),
    }));
    void patchDoc('users', currentUser.uid, {
      calendarSyncEnabled: false,
      calendarBackendConnected: false,
    });
    if (isLiveFirebase) {
      void disconnectServerGoogleCalendar().catch((err) => {
        captureAppError(err, { area: 'calendar_disconnect' });
        pushToast('Disconnected locally, but failed to clear server calendar events — try again if they reappear');
      });
    }
    pushToast('Disconnected Google Calendar and cleared synced events');
  }, [isLiveFirebase, currentUser, snapshotRef, setCalendarTokenVersion, setSnapshot, patchDoc, pushToast]);

  const updateSelectedCalendars = useCallback(
    async (calendarIds: string[]) => {
      const unique = Array.from(new Set(calendarIds));
      const nextIds = unique.length > 0 ? unique : ['primary'];
      const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
      const updatedProfile: UserProfile = {
        ...existingProfile,
        selectedCalendarIds: nextIds,
      };
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [currentUser.uid]: updatedProfile },
      }));
      void patchDoc('users', currentUser.uid, { selectedCalendarIds: nextIds });
      if (isLiveFirebase && existingProfile.calendarBackendConnected) {
        setCalendarSyncing(true);
        try {
          const res = await syncServerGoogleCalendar({
            timezone: getBrowserTimeZone(),
            selectedCalendarIds: nextIds,
          });
          setLastCalendarSyncAt(res.lastSyncedAt || new Date().toISOString());
          pushToast(`Saved calendars — synced ${res.externalCount} events`);
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Failed to sync selected calendars');
        } finally {
          setCalendarSyncing(false);
        }
      }
    },
    [currentUser, isLiveFirebase, snapshotRef, setSnapshot, patchDoc, pushToast]
  );

  const updateTaskCalendarId = useCallback(
    async (calendarId: string) => {
      const nextCalId = calendarId.trim() || 'primary';
      const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
      const updatedProfile: UserProfile = {
        ...existingProfile,
        taskCalendarId: nextCalId,
      };
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [currentUser.uid]: updatedProfile },
      }));
      void patchDoc('users', currentUser.uid, { taskCalendarId: nextCalId });
      if (isLiveFirebase && existingProfile.calendarBackendConnected) {
        setCalendarSyncing(true);
        try {
          const res = await syncServerGoogleCalendar({
            timezone: getBrowserTimeZone(),
            taskCalendarId: nextCalId,
          });
          setLastCalendarSyncAt(res.lastSyncedAt || new Date().toISOString());
          pushToast(`Saved task calendar — synced ${res.pushedCount} tasks`);
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Failed to update task calendar');
        } finally {
          setCalendarSyncing(false);
        }
      }
    },
    [currentUser, isLiveFirebase, snapshotRef, setSnapshot, patchDoc, pushToast]
  );

  const pushTaskToCalendar = useCallback(
    async (taskId: string): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) {
        pushToast('Sign in with Google to push tasks to Google Calendar');
        return false;
      }
      const task = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!task) return false;
      if (!task.scheduledDate) {
        pushToast('Schedule a date on this task first');
        return false;
      }
      if (!currentUser.calendarBackendConnected) {
        pushToast('Connect Google Calendar in Settings first');
        return false;
      }
      try {
        const eventId = await pushSingleTaskToServerCalendar(taskId, getBrowserTimeZone());
        const nowIso = new Date().toISOString();
        setSnapshot((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId
              ? { ...t, googleCalendarEventId: eventId, googleCalendarSyncedAt: nowIso }
              : t
          ),
        }));
        pushToast(`Added "${task.title}" to Google Calendar`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to push task to Google Calendar';
        pushToast(
          msg.includes('CALENDAR_NOT_CONNECTED')
            ? 'Reconnect Google Calendar in Settings first'
            : msg
        );
        return false;
      }
    },
    [isLiveFirebase, firebaseUser, currentUser.calendarBackendConnected, snapshotRef, setSnapshot, pushToast]
  );

  const addIcsCalendarFeed = useCallback(
    async (url: string, name?: string): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) {
        pushToast('Sign in with Google first to connect external calendar feeds');
        return false;
      }
      setCalendarSyncing(true);
      try {
        const res = await addServerIcsCalendarFeed(url, name, getBrowserTimeZone());
        setLastCalendarSyncAt(res.lastSyncedAt || new Date().toISOString());
        const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
        setSnapshot((prev) => ({
          ...prev,
          users: {
            ...prev.users,
            [currentUser.uid]: {
              ...existingProfile,
              icsCalendarFeeds: res.feeds,
              lastCalendarSyncAt: res.lastSyncedAt,
            },
          },
        }));
        pushToast(
          `Connected "${res.feed?.name || name || 'Calendar Feed'}" (${res.eventCount} events synced)`
        );
        return true;
      } catch (err) {
        captureAppError(err, { area: 'ics_feed_add' });
        const msg = err instanceof Error ? err.message : 'Could not add calendar feed';
        pushToast(msg);
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser, snapshotRef, setSnapshot, pushToast]
  );

  const removeIcsCalendarFeed = useCallback(
    async (feedId: string): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) return false;
      setCalendarSyncing(true);
      try {
        const res = await removeServerIcsCalendarFeed(feedId);
        const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
        setSnapshot((prev) => ({
          ...prev,
          users: {
            ...prev.users,
            [currentUser.uid]: {
              ...existingProfile,
              icsCalendarFeeds: res.feeds,
            },
          },
          calendarEvents: prev.calendarEvents.filter(
            (ev) => !(ev.source === 'ics' && ev.feedId === feedId)
          ),
        }));
        pushToast('Removed calendar feed');
        return true;
      } catch (err) {
        captureAppError(err, { area: 'ics_feed_remove' });
        pushToast(err instanceof Error ? err.message : 'Could not remove calendar feed');
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser, snapshotRef, setSnapshot, pushToast]
  );

  const toggleIcsCalendarFeed = useCallback(
    async (feedId: string, enabled: boolean): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) return false;
      setCalendarSyncing(true);
      try {
        const res = await toggleServerIcsCalendarFeed(feedId, enabled, getBrowserTimeZone());
        setLastCalendarSyncAt(res.lastSyncedAt || new Date().toISOString());
        const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
        setSnapshot((prev) => ({
          ...prev,
          users: {
            ...prev.users,
            [currentUser.uid]: {
              ...existingProfile,
              icsCalendarFeeds: res.feeds,
              lastCalendarSyncAt: res.lastSyncedAt,
            },
          },
          calendarEvents: enabled
            ? prev.calendarEvents
            : prev.calendarEvents.filter(
                (ev) => !(ev.source === 'ics' && ev.feedId === feedId)
              ),
        }));
        pushToast(enabled ? `Calendar feed enabled (${res.eventCount} events)` : 'Calendar feed paused');
        return true;
      } catch (err) {
        captureAppError(err, { area: 'ics_feed_toggle' });
        pushToast(err instanceof Error ? err.message : 'Could not update calendar feed');
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser, snapshotRef, setSnapshot, pushToast]
  );

  const syncIcsFeedsNow = useCallback(
    async (interactive = false): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) return false;
      const feeds = currentUser.icsCalendarFeeds || [];
      if (!feeds.some((f) => f.enabled)) {
        if (interactive) pushToast('Add an Apple or .ics calendar feed in Settings first');
        return false;
      }
      setCalendarSyncing(true);
      try {
        const res = await syncServerIcsCalendarFeeds(getBrowserTimeZone());
        setLastCalendarSyncAt(res.lastSyncedAt || new Date().toISOString());
        if (interactive) {
          pushToast(`Synced ${res.feedCount} calendar ${res.feedCount === 1 ? 'feed' : 'feeds'} (${res.eventCount} events)`);
        }
        return true;
      } catch (err) {
        const errCode = (err as { code?: string } | null)?.code || '';
        const isRateLimited =
          errCode === 'functions/resource-exhausted' || errCode === 'resource-exhausted';
        if (!isRateLimited) {
          captureAppError(err, { area: 'ics_feed_sync' });
        }
        if (interactive) {
          pushToast(err instanceof Error ? err.message : 'Calendar feed sync failed');
        }
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser.icsCalendarFeeds, pushToast]
  );

  const startupCalendarSyncAttemptedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isLiveFirebase || !firebaseUser) {
      startupCalendarSyncAttemptedUidRef.current = null;
      return;
    }
    if (!tasksHydrated) return;
    if (startupCalendarSyncAttemptedUidRef.current === currentUser.uid) return;
    startupCalendarSyncAttemptedUidRef.current = currentUser.uid;

    if (!currentUser.calendarAutoSyncOnStart) return;

    if (currentUser.calendarSyncEnabled) {
      if (currentUser.calendarBackendConnected) {
        void syncGoogleCalendarNow(false);
      } else {
        pushToast('Google Calendar disconnected — connect in Settings to resume sync');
      }
    }

    if ((currentUser.icsCalendarFeeds || []).some((f) => f.enabled)) {
      void syncIcsFeedsNow(false);
    }
  }, [
    isLiveFirebase,
    firebaseUser,
    tasksHydrated,
    currentUser.uid,
    currentUser.calendarSyncEnabled,
    currentUser.calendarAutoSyncOnStart,
    currentUser.calendarBackendConnected,
    currentUser.icsCalendarFeeds,
    syncGoogleCalendarNow,
    syncIcsFeedsNow,
    pushToast,
  ]);

  const toggleCalendarEventIncluded = useCallback(
    (eventId: string) => {
      const existing = snapshotRef.current.calendarEvents.find((ev) => ev.id === eventId);
      if (!existing) return;
      const nextExcluded = !existing.excludeFromBandwidth;
      const updated = { ...existing, excludeFromBandwidth: nextExcluded };
      setSnapshot((prev) => ({
        ...prev,
        calendarEvents: prev.calendarEvents.map((ev) => (ev.id === eventId ? updated : ev)),
      }));
      void patchDoc('calendarEvents', eventId, { excludeFromBandwidth: nextExcluded });
    },
    [snapshotRef, setSnapshot, patchDoc]
  );

  const updateCalendarEventComplexity = useCallback(
    (eventId: string, complexity: ComplexityLevel) => {
      const existing = snapshotRef.current.calendarEvents.find((ev) => ev.id === eventId);
      if (!existing) return;
      const updated = { ...existing, complexity };
      setSnapshot((prev) => ({
        ...prev,
        calendarEvents: prev.calendarEvents.map((ev) => (ev.id === eventId ? updated : ev)),
      }));
      void patchDoc('calendarEvents', eventId, { complexity });
    },
    [snapshotRef, setSnapshot, patchDoc]
  );

  const setDailyCapacityOverride = useCallback(
    (dateStr: string, capacityPct: number | null, label = 'Custom capacity') => {
      const overrideId = `${currentUser.uid}_${dateStr}`;
      if (capacityPct === null) {
        setSnapshot((prev) => ({
          ...prev,
          dailyOverrides: prev.dailyOverrides.filter((o) => o.id !== overrideId),
        }));
        void removeDoc('dailyOverrides', overrideId);
        pushToast('Restored normal daily capacity');
        return;
      }

      const item: DailyCapacityOverride = {
        id: overrideId,
        uid: currentUser.uid,
        householdId: activeHouseholdId,
        date: dateStr,
        capacityPct: Math.max(10, Math.min(200, Math.round(capacityPct))),
        label,
      };

      setSnapshot((prev) => ({
        ...prev,
        dailyOverrides: [...prev.dailyOverrides.filter((o) => o.id !== overrideId), item],
      }));
      void syncDoc('dailyOverrides', overrideId, item);
      pushToast(`${label} set to ${item.capacityPct}%`);
    },
    [currentUser.uid, activeHouseholdId, setSnapshot, removeDoc, syncDoc, pushToast]
  );

  const updateCurrentUserProfile = useCallback(
    (patch: Partial<UserProfile>, firestorePatchOverride?: Record<string, unknown>) => {
      // Guard against overwriting real Firestore settings before the profile snapshot arrives
      if (isLiveFirebase && !snapshotRef.current.users[currentUser.uid]) return;
      const existing = snapshotRef.current.users[currentUser.uid] || currentUser;
      const nextName = patch.displayName ?? existing.displayName;
      const nextInitials = patch.displayName
        ? deriveInitials(nextName)
        : patch.initials ?? existing.initials;
      const updated: UserProfile = {
        ...existing,
        ...patch,
        initials: nextInitials,
      };
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [currentUser.uid]: updated },
      }));
      const serverPatch: Record<string, unknown> = firestorePatchOverride
        ? { ...firestorePatchOverride }
        : { ...(patch as Record<string, unknown>) };
      if (patch.displayName !== undefined) {
        serverPatch.initials = nextInitials;
      }
      void patchDoc('users', currentUser.uid, serverPatch);
    },
    [isLiveFirebase, currentUser, snapshotRef, setSnapshot, patchDoc]
  );

  const updateThemeSettings = useCallback(
    (patch: Partial<ThemeSettings>) => {
      updateCurrentUserProfile(
        { theme: { ...currentUser.theme, ...patch } },
        flattenNestedPatch('theme', patch as Record<string, unknown>)
      );
    },
    [currentUser.theme, updateCurrentUserProfile]
  );

  const updateDashboardSettings = useCallback(
    (patch: Partial<DashboardSettings>) => {
      updateCurrentUserProfile(
        { dashboard: { ...currentUser.dashboard, ...patch } },
        flattenNestedPatch('dashboard', patch as Record<string, unknown>)
      );
    },
    [currentUser.dashboard, updateCurrentUserProfile]
  );

  const updateBandwidthSettings = useCallback(
    (patch: Partial<BandwidthSettings>) => {
      updateCurrentUserProfile(
        { bandwidth: { ...currentUser.bandwidth, ...patch } },
        flattenNestedPatch('bandwidth', patch as Record<string, unknown>)
      );
    },
    [currentUser.bandwidth, updateCurrentUserProfile]
  );

  const updateMorningBriefingSettings = useCallback(
    (patch: Partial<MorningBriefingSettings>) => {
      const base: MorningBriefingSettings = currentUser.morningBriefing ?? {
        mode: 'in_app_banner',
        time: '09:00',
      };
      const timezone =
        patch.timezone ||
        base.timezone ||
        (typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : 'UTC');
      const nextPatch: Partial<MorningBriefingSettings> = {
        ...patch,
        timezone,
      };
      updateCurrentUserProfile(
        {
          morningBriefing: {
            ...base,
            ...nextPatch,
          },
        },
        flattenNestedPatch('morningBriefing', nextPatch as Record<string, unknown>)
      );
    },
    [currentUser.morningBriefing, updateCurrentUserProfile]
  );

  const enableNotifications = useCallback(async (): Promise<boolean> => {
    const token = await registerPushToken();
    const granted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
    if (granted) {
      updateCurrentUserProfile({ notificationsEnabled: true });
      if (token && isLiveFirebase) {
        const db = getFirebaseDb();
        if (db) {
          await setDoc(
            doc(db, 'users', currentUser.uid),
            { fcmTokens: arrayUnion(token) },
            { merge: true }
          );
        }
      }
      showLocalBrowserNotification(
        `${currentUser.bandwidth.metricName} Notifications Enabled`,
        'You will be notified when tasks are assigned to you or reminders trigger.'
      );
      pushToast('Notifications enabled!');
      return true;
    }
    pushToast('Notification permission was blocked by the browser');
    return false;
  }, [currentUser.uid, currentUser.bandwidth.metricName, isLiveFirebase, updateCurrentUserProfile, pushToast]);

  const connectGoogleDrive = useCallback(async (): Promise<boolean> => {
    if (!isLiveFirebase || !firebaseUser) {
      pushToast('Sign in with Google first to connect Google Drive');
      return false;
    }
    setDriveSyncing(true);
    try {
      let bindHash: string | undefined;
      if (
        !isNativeAndroid() &&
        typeof window !== 'undefined' &&
        typeof document !== 'undefined' &&
        window.crypto?.getRandomValues &&
        window.crypto?.subtle
      ) {
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        const bindToken = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const digest = await window.crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(bindToken)
        );
        bindHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
        const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
        document.cookie = `bw_gcal_oauth=${bindToken}; Path=/api/gcal-oauth-callback; Max-Age=600; SameSite=Lax${secureFlag}`;
      }

      const existing = snapshotRef.current.users[currentUser.uid] || currentUser;
      const authUrl = await startServerGoogleDriveOAuth({
        timezone: getBrowserTimeZone(),
        bindHash,
        includeNotes: existing.driveIncludeNotes !== false,
        includePrivate: Boolean(existing.driveIncludePrivate),
        autoSyncEnabled: existing.driveAutoSyncEnabled !== false,
      });

      if (isNativeAndroid()) {
        await openExternalUrl(authUrl);
        pushToast('Finish connecting Google Drive in your browser, then return to Bandwidth');
        return true;
      }

      const popup = window.open(
        authUrl,
        'bandwidth_gdrive_oauth',
        'width=520,height=680,menubar=no,toolbar=no,status=no'
      );
      if (!popup) {
        window.location.href = authUrl;
        return true;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        const cleanup = () => {
          if (settled) return;
          settled = true;
          window.removeEventListener('message', onMsg);
          window.clearInterval(pollTimer);
          resolve();
        };
        const onMsg = (ev: MessageEvent) => {
          if (ev.origin !== window.location.origin) return;
          if (
            ev.data &&
            typeof ev.data === 'object' &&
            ev.data.type === 'BANDWIDTH_GDRIVE_OAUTH_DONE'
          ) {
            if (ev.data.success) {
              pushToast('Google Drive connected! Bandwidth Snapshot.txt is ready for Gemini.');
            }
            cleanup();
          }
        };
        window.addEventListener('message', onMsg);
        const pollTimer = window.setInterval(() => {
          if (popup.closed) cleanup();
        }, 500);
      });
      return true;
    } catch (err) {
      captureAppError(err, { area: 'drive_connect' });
      const msg = err instanceof Error ? err.message : 'Could not connect Google Drive';
      pushToast(msg);
      return false;
    } finally {
      setDriveSyncing(false);
    }
  }, [isLiveFirebase, firebaseUser, currentUser, snapshotRef, pushToast]);

  const syncGoogleDriveNow = useCallback(async (): Promise<boolean> => {
    if (!isLiveFirebase || !firebaseUser) {
      pushToast('Sign in with Google first to sync to Google Drive');
      return false;
    }
    const existing = snapshotRef.current.users[currentUser.uid] || currentUser;
    if (!existing.driveBackendConnected) {
      pushToast('Connect Google Drive in Settings first');
      return false;
    }
    setDriveSyncing(true);
    try {
      const res = await syncServerGoogleDriveSnapshot({
        timezone: getBrowserTimeZone(),
        includeNotes: existing.driveIncludeNotes !== false,
        includePrivate: Boolean(existing.driveIncludePrivate),
        autoSyncEnabled: existing.driveAutoSyncEnabled !== false,
      });
      const syncedAt = res.lastSyncedAt || new Date().toISOString();
      setLastDriveSyncAt(syncedAt);
      setSnapshot((prev) => {
        const cur = prev.users[currentUser.uid];
        if (!cur) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [currentUser.uid]: {
              ...cur,
              driveBackendConnected: true,
              driveSyncEnabled: true,
              driveSnapshotFileName: res.fileName || cur.driveSnapshotFileName || 'Bandwidth Snapshot.txt',
              driveSnapshotWebViewLink: res.webViewLink ?? cur.driveSnapshotWebViewLink ?? null,
              lastDriveSyncAt: syncedAt,
              driveSyncError: null,
            },
          },
        };
      });
      pushToast(`Synced ${res.fileName || 'Bandwidth Snapshot.txt'} to Google Drive`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive sync failed';
      if (msg.includes('DRIVE_NOT_CONNECTED')) {
        pushToast('Google Drive disconnected — tap Connect to authorize again');
        return false;
      }
      captureAppError(err, { area: 'drive_sync' });
      pushToast(msg);
      return false;
    } finally {
      setDriveSyncing(false);
    }
  }, [isLiveFirebase, firebaseUser, currentUser, snapshotRef, setSnapshot, pushToast]);

  const updateGoogleDriveSettings = useCallback(
    async (patch: DriveSyncOptionsPatch): Promise<boolean> => {
      const existing = snapshotRef.current.users[currentUser.uid] || currentUser;
      const nextIncludeNotes =
        patch.includeNotes !== undefined ? patch.includeNotes : existing.driveIncludeNotes !== false;
      const nextIncludePrivate =
        patch.includePrivate !== undefined
          ? patch.includePrivate
          : Boolean(existing.driveIncludePrivate);
      const nextAutoSync =
        patch.autoSyncEnabled !== undefined
          ? patch.autoSyncEnabled
          : existing.driveAutoSyncEnabled !== false;

      setSnapshot((prev) => {
        const cur = prev.users[currentUser.uid];
        if (!cur) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [currentUser.uid]: {
              ...cur,
              driveIncludeNotes: nextIncludeNotes,
              driveIncludePrivate: nextIncludePrivate,
              driveAutoSyncEnabled: nextAutoSync,
            },
          },
        };
      });

      if (!isLiveFirebase || !firebaseUser) {
        return true;
      }

      setDriveSyncing(true);
      try {
        const res = await updateServerGoogleDriveSyncSettings({
          timezone: getBrowserTimeZone(),
          includeNotes: nextIncludeNotes,
          includePrivate: nextIncludePrivate,
          autoSyncEnabled: nextAutoSync,
        });
        if (res.lastSyncedAt) {
          setLastDriveSyncAt(res.lastSyncedAt);
        }
        if (res.synced) {
          pushToast('Saved Drive settings and updated Bandwidth Snapshot.txt');
        } else {
          pushToast('Saved Google Drive sync preferences');
        }
        return true;
      } catch (err) {
        captureAppError(err, { area: 'drive_settings' });
        const msg = err instanceof Error ? err.message : 'Failed to update Drive settings';
        pushToast(msg);
        return false;
      } finally {
        setDriveSyncing(false);
      }
    },
    [isLiveFirebase, firebaseUser, currentUser, snapshotRef, setSnapshot, pushToast]
  );

  const disconnectGoogleDrive = useCallback(async (): Promise<void> => {
    setSnapshot((prev) => {
      const cur = prev.users[currentUser.uid];
      if (!cur) return prev;
      return {
        ...prev,
        users: {
          ...prev.users,
          [currentUser.uid]: {
            ...cur,
            driveSyncEnabled: false,
            driveBackendConnected: false,
            driveSnapshotFileName: null,
            driveSnapshotWebViewLink: null,
            driveSyncError: null,
          },
        },
      };
    });
    if (isLiveFirebase && firebaseUser) {
      setDriveSyncing(true);
      try {
        await disconnectServerGoogleDrive();
        pushToast('Disconnected Google Drive sync (existing file in Drive was left untouched)');
      } catch (err) {
        captureAppError(err, { area: 'drive_disconnect' });
        pushToast('Disconnected locally, but server disconnect failed — try again if it reconnects');
      } finally {
        setDriveSyncing(false);
      }
    } else {
      pushToast('Disconnected Google Drive sync');
    }
  }, [isLiveFirebase, firebaseUser, currentUser.uid, setSnapshot, pushToast]);

  return {
    calendarConnected,
    calendarSyncing,
    lastCalendarSyncAt: effectiveLastCalendarSyncAt,
    connectGoogleCalendar,
    disconnectGoogleCalendar,
    syncGoogleCalendarNow,
    updateSelectedCalendars,
    updateTaskCalendarId,
    pushTaskToCalendar,
    addIcsCalendarFeed,
    removeIcsCalendarFeed,
    toggleIcsCalendarFeed,
    syncIcsFeedsNow,
    driveConnected,
    driveSyncing,
    lastDriveSyncAt: effectiveLastDriveSyncAt,
    connectGoogleDrive,
    disconnectGoogleDrive,
    syncGoogleDriveNow,
    updateGoogleDriveSettings,
    toggleCalendarEventIncluded,
    updateCalendarEventComplexity,
    setDailyCapacityOverride,
    updateCurrentUserProfile,
    updateThemeSettings,
    updateDashboardSettings,
    updateBandwidthSettings,
    updateMorningBriefingSettings,
    enableNotifications,
  };
}
