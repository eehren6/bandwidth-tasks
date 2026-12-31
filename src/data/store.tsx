import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import {
  BandwidthSettings,
  CalendarEventItem,
  ComplexityLevel,
  DailyCapacityOverride,
  DashboardSettings,
  Household,
  MorningBriefingSettings,
  Note,
  NoteList,
  RecurrenceEditScope,
  Tag,
  Task,
  TaskList,
  ThemeSettings,
  UserProfile,
} from '../types/models';
import { HouseholdStateSnapshot } from './seedData';
import { applyMaterialYouTheme } from '../lib/theme';
import { sortTaskLists } from '../lib/taskSorting';
import { rolloverExpiredRecurringTasks } from '../lib/taskTransitions';
import { getTodayString } from '../lib/dateUtils';
import { TickTickImportPreview } from '../lib/ticktickImport';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  ACTIVE_USER_KEY,
  createDefaultUserProfile,
  createEmptyLiveSnapshot,
  loadDemoSnapshot,
  STORAGE_KEY,
} from './storeHelpers';
import {
  deleteFirestoreDoc,
  patchFirestoreDoc,
  writeFirestoreDoc,
} from './firestoreRepo';
import { ToastProvider, useToastActions } from './toastContext';
import { useFirestoreSubscriptions } from './useFirestoreSubscriptions';
import { useTaskAlertEffects } from './useTaskAlertEffects';
import { useAuthWorkspaceActions } from './useAuthWorkspaceActions';
import { useTaskActions } from './useTaskActions';
import { useNoteListTagActions } from './useNoteListTagActions';
import { useCalendarProfileActions } from './useCalendarProfileActions';

export type { ToastNotice } from './toastContext';

export interface AppStateContextValue {
  mode: 'demo' | 'firebase';
  firebaseReady: boolean;
  firebaseUser: FirebaseUser | null;
  authLoading: boolean;
  tasksHydrated: boolean;
  needsLogin: boolean;
  household: Household;
  currentUser: UserProfile;
  otherMembers: UserProfile[];
  visibleOtherMembers: UserProfile[];
  allMembers: UserProfile[];
  visibleLists: TaskList[];
  visibleNoteLists: NoteList[];
  visibleTasks: Task[];
  pendingAssignedTasks: Task[];
  declinedAssignedTasks: Task[];
  visibleNotes: Note[];
  tags: Tag[];
  calendarEvents: CalendarEventItem[];
  dailyOverrides: DailyCapacityOverride[];
  calendarConnected: boolean;
  calendarSyncing: boolean;
  lastCalendarSyncAt: string | null;
  driveConnected: boolean;
  driveSyncing: boolean;
  lastDriveSyncAt: string | null;
}

export interface AppActionsContextValue {
  enterPreviewMode: () => void;
  pushToast: (message: string, actionLabel?: string, onAction?: () => void) => void;

  // Workspace members (up to 5) & auth
  switchDemoUser: (uid: string) => void;
  addDemoMember: (displayName: string, email: string) => boolean;
  removeDemoMember: (uid: string) => void;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  deleteMyAccount: () => Promise<{ ok: boolean; error?: string }>;
  joinHouseholdByCode: (code: string) => Promise<boolean>;
  rotateInviteCode: () => Promise<string | null>;
  resetDemoData: () => void;

  // Task CRUD & assignment actions
  createTask: (input: Partial<Task> & { title: string }) => Task;
  updateTask: (taskId: string, patch: Partial<Task>, scope?: RecurrenceEditScope) => void;
  archiveTask: (taskId: string) => void;
  deleteTask: (taskId: string, scope?: RecurrenceEditScope) => void;
  toggleTaskComplete: (taskId: string) => void;
  clearCompletedToday: (taskIds: string[]) => void;
  pushTaskToTomorrow: (taskId: string) => void;
  moveTaskToDate: (taskId: string, dateStr: string) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  setTaskActualBandwidth: (taskId: string, actualPct: number | null) => void;
  acceptAssignedTask: (taskId: string, keepAssignerAsWatcher?: boolean) => void;
  declineAssignedTask: (taskId: string, reason?: string) => void;
  reclaimDeclinedTask: (taskId: string) => void;

  // Notes CRUD
  createNote: (input: Partial<Note> & { title: string }) => Note;
  updateNote: (noteId: string, patch: Partial<Note>) => void;
  deleteNote: (noteId: string) => void;
  toggleNoteChecklistItem: (noteId: string, itemId: string) => void;
  convertNoteToTask: (
    noteId: string,
    noteOverride?: Partial<Note>,
    options?: { deleteOriginal?: boolean }
  ) => Task | null;

  // Lists & Tags
  createList: (input: Omit<TaskList, 'id' | 'householdId' | 'ownerId' | 'order'>) => TaskList;
  updateList: (listId: string, patch: Partial<TaskList>) => void;
  deleteList: (
    listId: string,
    options?: { taskAction?: 'move' | 'delete'; targetListId?: string }
  ) => void;
  createNoteList: (
    input: Omit<NoteList, 'id' | 'householdId' | 'ownerId' | 'order' | 'createdAt' | 'updatedAt'>
  ) => NoteList;
  updateNoteList: (noteListId: string, patch: Partial<NoteList>) => void;
  deleteNoteList: (noteListId: string) => void;
  createTag: (name: string, color: string) => Tag;
  deleteTag: (tagId: string) => void;

  // TickTick Import
  importTickTickBackup: (preview: TickTickImportPreview) => Promise<{
    listsCreated: number;
    tagsCreated: number;
    tasksImported: number;
    notesImported: number;
  }>;

  // Calendar events & Daily capacity overrides
  connectGoogleCalendar: () => Promise<boolean>;
  disconnectGoogleCalendar: () => void;
  syncGoogleCalendarNow: (interactive?: boolean) => Promise<boolean>;
  updateSelectedCalendars: (calendarIds: string[]) => Promise<void>;
  updateTaskCalendarId: (calendarId: string) => Promise<void>;
  pushTaskToCalendar: (taskId: string) => Promise<boolean>;
  addIcsCalendarFeed: (url: string, name?: string) => Promise<boolean>;
  removeIcsCalendarFeed: (feedId: string) => Promise<boolean>;
  toggleIcsCalendarFeed: (feedId: string, enabled: boolean) => Promise<boolean>;
  syncIcsFeedsNow: (interactive?: boolean) => Promise<boolean>;
  connectGoogleDrive: () => Promise<boolean>;
  disconnectGoogleDrive: () => Promise<void>;
  syncGoogleDriveNow: () => Promise<boolean>;
  updateGoogleDriveSettings: (patch: {
    includeNotes?: boolean;
    includePrivate?: boolean;
    autoSyncEnabled?: boolean;
  }) => Promise<boolean>;
  toggleCalendarEventIncluded: (eventId: string) => void;
  updateCalendarEventComplexity: (eventId: string, complexity: ComplexityLevel) => void;
  setDailyCapacityOverride: (dateStr: string, capacityPct: number | null, label?: string) => void;

  // Settings & Customizations
  updateThemeSettings: (patch: Partial<ThemeSettings>) => void;
  updateDashboardSettings: (patch: Partial<DashboardSettings>) => void;
  updateBandwidthSettings: (patch: Partial<BandwidthSettings>) => void;
  updateMorningBriefingSettings: (patch: Partial<MorningBriefingSettings>) => void;
  updateCurrentUserProfile: (patch: Partial<UserProfile>) => void;
  enableNotifications: () => Promise<boolean>;
}

export type AppStoreContextValue = AppStateContextValue & AppActionsContextValue;

const AppStoreContext = createContext<AppStoreContextValue | null>(null);
const AppStateContext = createContext<AppStateContextValue | null>(null);
const AppActionsContext = createContext<AppActionsContextValue | null>(null);

const AppStoreInner: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pushToast } = useToastActions();

  const [snapshot, setSnapshot] = useState<HouseholdStateSnapshot>(() =>
    isFirebaseConfigured ? createEmptyLiveSnapshot() : loadDemoSnapshot()
  );
  const [previewOverride, setPreviewOverride] = useState<boolean>(false);
  const [demoUid, setDemoUid] = useState<string>(() => {
    try {
      return localStorage.getItem(ACTIVE_USER_KEY) || 'user-alex';
    } catch {
      return 'user-alex';
    }
  });
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(isFirebaseConfigured);
  const [tasksHydrated, setTasksHydrated] = useState<boolean>(!isFirebaseConfigured);
  const [calendarTokenVersion, setCalendarTokenVersion] = useState<number>(0);

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const previewOverrideRef = useRef(previewOverride);
  previewOverrideRef.current = previewOverride;

  const isLiveFirebase = isFirebaseConfigured && Boolean(firebaseUser);
  const needsLogin = isFirebaseConfigured && !firebaseUser && !previewOverride;

  const enterPreviewMode = useCallback(() => {
    setSnapshot(loadDemoSnapshot());
    setPreviewOverride(true);
    setTasksHydrated(true);
  }, []);

  useEffect(() => {
    if (isLiveFirebase || needsLogin) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors
    }
  }, [snapshot, isLiveFirebase, needsLogin]);

  useFirestoreSubscriptions({
    isLiveFirebase,
    firebaseUser,
    previewOverrideRef,
    setFirebaseUser,
    setAuthLoading,
    setPreviewOverride,
    setTasksHydrated,
    setSnapshot,
    pushToast,
  });

  const activeUid = isLiveFirebase && firebaseUser ? firebaseUser.uid : demoUid;
  const allMembers = useMemo(() => Object.values(snapshot.users), [snapshot.users]);
  const currentUser = useMemo<UserProfile>(() => {
    if (isLiveFirebase && firebaseUser && !snapshot.users[activeUid]) {
      const name = firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Me';
      return createDefaultUserProfile({
        uid: firebaseUser.uid,
        displayName: name,
        email: firebaseUser.email || '',
        householdId: snapshot.household.id,
        photoURL: firebaseUser.photoURL || undefined,
        shareTasksWithGroup: false,
      });
    }
    return (
      snapshot.users[activeUid] ||
      allMembers[0] ||
      createDefaultUserProfile({
        uid: activeUid,
        displayName: 'Alex',
        email: 'alex@gmail.com',
        householdId: snapshot.household.id,
        shareTasksWithGroup: true,
      })
    );
  }, [isLiveFirebase, firebaseUser, snapshot.users, activeUid, allMembers, snapshot.household.id]);

  const activeHouseholdId = currentUser.householdId || snapshot.household.id;

  const otherMembers = useMemo(
    () => allMembers.filter((m) => m.uid !== currentUser.uid),
    [allMembers, currentUser.uid]
  );

  const visibleOtherMembers = useMemo(
    () => otherMembers.filter((m) => m.shareTasksWithGroup),
    [otherMembers]
  );

  useEffect(() => {
    applyMaterialYouTheme(currentUser.theme);
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
      if (currentUser.theme.mode === 'system') {
        applyMaterialYouTheme(currentUser.theme);
      }
    };
    mq?.addEventListener?.('change', onSchemeChange);
    return () => mq?.removeEventListener?.('change', onSchemeChange);
  }, [currentUser.theme]);

  const visibleLists = useMemo(() => {
    return sortTaskLists(
      snapshot.lists.filter((l) => !l.isPrivate || l.ownerId === currentUser.uid)
    );
  }, [snapshot.lists, currentUser.uid]);

  const visibleNoteLists = useMemo(() => {
    return (snapshot.noteLists || [])
      .filter((l) => !l.isPrivate || l.ownerId === currentUser.uid)
      .sort((a, b) => {
        if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
        return a.order - b.order;
      });
  }, [snapshot.noteLists, currentUser.uid]);

  const visibleListIds = useMemo(() => new Set(visibleLists.map((l) => l.id)), [visibleLists]);

  const visibleTasks = useMemo(() => {
    return snapshot.tasks.filter((t) => {
      if (t.isPrivate && t.ownerId !== currentUser.uid) return false;
      if (t.listId && !visibleListIds.has(t.listId)) {
        const parentList = snapshot.lists.find((l) => l.id === t.listId);
        if (parentList?.isPrivate && parentList.ownerId !== currentUser.uid) return false;
      }
      if (t.assigneeId === currentUser.uid || t.ownerId === currentUser.uid) return true;
      const assignee = snapshot.users[t.assigneeId];
      return Boolean(assignee?.shareTasksWithGroup);
    });
  }, [snapshot.tasks, snapshot.lists, snapshot.users, visibleListIds, currentUser.uid]);

  const pendingAssignedTasks = useMemo(() => {
    return visibleTasks.filter(
      (t) =>
        t.status === 'todo' &&
        t.assigneeId === currentUser.uid &&
        t.assignmentStatus === 'pending'
    );
  }, [visibleTasks, currentUser.uid]);

  const declinedAssignedTasks = useMemo(() => {
    return visibleTasks.filter(
      (t) =>
        t.status === 'todo' &&
        t.assigneeId === currentUser.uid &&
        t.assignmentStatus === 'declined'
    );
  }, [visibleTasks, currentUser.uid]);

  const visibleNotes = useMemo(() => {
    return snapshot.notes
      .filter((n) => !n.isPrivate || n.ownerId === currentUser.uid)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [snapshot.notes, currentUser.uid]);

  useTaskAlertEffects({
    tasksHydrated,
    currentUserUid: currentUser.uid,
    pendingAssignedTasks,
    visibleTasks,
    visibleNotes,
    users: snapshot.users,
    pushToast,
  });

  const syncDoc = useCallback(
    (colName: string, docId: string, data: unknown): Promise<boolean> => {
      if (!isLiveFirebase) return Promise.resolve(true);
      return writeFirestoreDoc(colName, docId, data, { onErrorToast: pushToast });
    },
    [isLiveFirebase, pushToast]
  );

  const patchDoc = useCallback(
    (colName: string, docId: string, patch: Record<string, unknown>): Promise<boolean> => {
      if (!isLiveFirebase) return Promise.resolve(true);
      return patchFirestoreDoc(colName, docId, patch, { onErrorToast: pushToast });
    },
    [isLiveFirebase, pushToast]
  );

  const removeDoc = useCallback(
    (colName: string, docId: string): Promise<boolean> => {
      if (!isLiveFirebase) return Promise.resolve(true);
      return deleteFirestoreDoc(colName, docId);
    },
    [isLiveFirebase]
  );

  // Auto-archive missed fixed-schedule recurring tasks on the date they recur
  // and spawn the current cycle's occurrence idempotently.
  // In live Firebase mode, rolloverExpiredRecurringTasksServer handles this server-side (D4)
  // so multi-device/multi-member clients never race or flip ownerId/assignmentStatus.
  useEffect(() => {
    if (isLiveFirebase || !tasksHydrated || !currentUser.uid) return;
    const todayStr = getTodayString();
    const nowIso = new Date().toISOString();
    const { archivedTasks, spawnedTasks } = rolloverExpiredRecurringTasks(
      snapshotRef.current.tasks,
      todayStr,
      nowIso,
      currentUser.uid
    );
    if (archivedTasks.length === 0 && spawnedTasks.length === 0) return;

    const archivedById = new Map(archivedTasks.map((t) => [t.id, t]));
    setSnapshot((prev) => {
      const existingIds = new Set(prev.tasks.map((t) => t.id));
      const nextTasks = prev.tasks.map((t) => archivedById.get(t.id) ?? t);
      for (const spawned of spawnedTasks) {
        if (!existingIds.has(spawned.id)) {
          nextTasks.push(spawned);
        }
      }
      return { ...prev, tasks: nextTasks };
    });

    for (const archived of archivedTasks) {
      void patchDoc('tasks', archived.id, {
        archived: true,
        recurrenceSeriesId: archived.recurrenceSeriesId ?? archived.id,
        updatedByUid: currentUser.uid,
        updatedAt: archived.updatedAt,
      });
    }
    for (const spawned of spawnedTasks) {
      void syncDoc('tasks', spawned.id, spawned);
    }
  }, [isLiveFirebase, tasksHydrated, currentUser.uid, snapshot.tasks, patchDoc, syncDoc]);

  const authWorkspace = useAuthWorkspaceActions({
    isLiveFirebase,
    firebaseUser,
    currentUserUid: currentUser.uid,
    activeHouseholdId,
    memberCount: allMembers.length,
    snapshotRef,
    setSnapshot,
    setDemoUid,
    setPreviewOverride,
    setCalendarTokenVersion,
    pushToast,
  });

  const taskActions = useTaskActions({
    isLiveFirebase,
    currentUserUid: currentUser.uid,
    currentUserDisplayName: currentUser.displayName,
    activeHouseholdId,
    visibleLists,
    snapshotRef,
    setSnapshot,
    syncDoc,
    patchDoc,
    removeDoc,
    pushToast,
  });

  const noteListTagActions = useNoteListTagActions({
    isLiveFirebase,
    currentUserUid: currentUser.uid,
    activeHouseholdId,
    visibleLists,
    snapshotRef,
    setSnapshot,
    createTask: taskActions.createTask,
    syncDoc,
    patchDoc,
    removeDoc,
    pushToast,
  });

  const calendarProfile = useCalendarProfileActions({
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
  });

  const stateValue = useMemo<AppStateContextValue>(
    () => ({
      mode: isLiveFirebase ? 'firebase' : 'demo',
      firebaseReady: isFirebaseConfigured,
      firebaseUser,
      authLoading,
      tasksHydrated,
      needsLogin,
      household: snapshot.household,
      currentUser,
      otherMembers,
      visibleOtherMembers,
      allMembers,
      visibleLists,
      visibleNoteLists,
      visibleTasks,
      pendingAssignedTasks,
      declinedAssignedTasks,
      visibleNotes,
      tags: snapshot.tags,
      calendarEvents: snapshot.calendarEvents,
      dailyOverrides: snapshot.dailyOverrides,
      calendarConnected: calendarProfile.calendarConnected,
      calendarSyncing: calendarProfile.calendarSyncing,
      lastCalendarSyncAt: calendarProfile.lastCalendarSyncAt,
      driveConnected: calendarProfile.driveConnected,
      driveSyncing: calendarProfile.driveSyncing,
      lastDriveSyncAt: calendarProfile.lastDriveSyncAt,
    }),
    [
      isLiveFirebase,
      firebaseUser,
      authLoading,
      tasksHydrated,
      needsLogin,
      snapshot.household,
      currentUser,
      otherMembers,
      visibleOtherMembers,
      allMembers,
      visibleLists,
      visibleNoteLists,
      visibleTasks,
      pendingAssignedTasks,
      declinedAssignedTasks,
      visibleNotes,
      snapshot.tags,
      snapshot.calendarEvents,
      snapshot.dailyOverrides,
      calendarProfile.calendarConnected,
      calendarProfile.calendarSyncing,
      calendarProfile.lastCalendarSyncAt,
      calendarProfile.driveConnected,
      calendarProfile.driveSyncing,
      calendarProfile.lastDriveSyncAt,
    ]
  );

  const actionsValue = useMemo<AppActionsContextValue>(
    () => ({
      enterPreviewMode,
      pushToast,
      switchDemoUser: authWorkspace.switchDemoUser,
      addDemoMember: authWorkspace.addDemoMember,
      removeDemoMember: authWorkspace.removeDemoMember,
      signInWithGoogle: authWorkspace.signInWithGoogle,
      signOutGoogle: authWorkspace.signOutGoogle,
      deleteMyAccount: authWorkspace.deleteMyAccount,
      joinHouseholdByCode: authWorkspace.joinHouseholdByCode,
      rotateInviteCode: authWorkspace.rotateInviteCode,
      resetDemoData: authWorkspace.resetDemoData,
      createTask: taskActions.createTask,
      updateTask: taskActions.updateTask,
      archiveTask: taskActions.archiveTask,
      deleteTask: taskActions.deleteTask,
      toggleTaskComplete: taskActions.toggleTaskComplete,
      clearCompletedToday: taskActions.clearCompletedToday,
      pushTaskToTomorrow: taskActions.pushTaskToTomorrow,
      moveTaskToDate: taskActions.moveTaskToDate,
      toggleSubtask: taskActions.toggleSubtask,
      setTaskActualBandwidth: taskActions.setTaskActualBandwidth,
      acceptAssignedTask: taskActions.acceptAssignedTask,
      declineAssignedTask: taskActions.declineAssignedTask,
      reclaimDeclinedTask: taskActions.reclaimDeclinedTask,
      createNote: noteListTagActions.createNote,
      updateNote: noteListTagActions.updateNote,
      deleteNote: noteListTagActions.deleteNote,
      toggleNoteChecklistItem: noteListTagActions.toggleNoteChecklistItem,
      convertNoteToTask: noteListTagActions.convertNoteToTask,
      createList: noteListTagActions.createList,
      updateList: noteListTagActions.updateList,
      deleteList: noteListTagActions.deleteList,
      createNoteList: noteListTagActions.createNoteList,
      updateNoteList: noteListTagActions.updateNoteList,
      deleteNoteList: noteListTagActions.deleteNoteList,
      createTag: noteListTagActions.createTag,
      deleteTag: noteListTagActions.deleteTag,
      importTickTickBackup: noteListTagActions.importTickTickBackup,
      connectGoogleCalendar: calendarProfile.connectGoogleCalendar,
      disconnectGoogleCalendar: calendarProfile.disconnectGoogleCalendar,
      syncGoogleCalendarNow: calendarProfile.syncGoogleCalendarNow,
      updateSelectedCalendars: calendarProfile.updateSelectedCalendars,
      updateTaskCalendarId: calendarProfile.updateTaskCalendarId,
      pushTaskToCalendar: calendarProfile.pushTaskToCalendar,
      addIcsCalendarFeed: calendarProfile.addIcsCalendarFeed,
      removeIcsCalendarFeed: calendarProfile.removeIcsCalendarFeed,
      toggleIcsCalendarFeed: calendarProfile.toggleIcsCalendarFeed,
      syncIcsFeedsNow: calendarProfile.syncIcsFeedsNow,
      connectGoogleDrive: calendarProfile.connectGoogleDrive,
      disconnectGoogleDrive: calendarProfile.disconnectGoogleDrive,
      syncGoogleDriveNow: calendarProfile.syncGoogleDriveNow,
      updateGoogleDriveSettings: calendarProfile.updateGoogleDriveSettings,
      toggleCalendarEventIncluded: calendarProfile.toggleCalendarEventIncluded,
      updateCalendarEventComplexity: calendarProfile.updateCalendarEventComplexity,
      setDailyCapacityOverride: calendarProfile.setDailyCapacityOverride,
      updateThemeSettings: calendarProfile.updateThemeSettings,
      updateDashboardSettings: calendarProfile.updateDashboardSettings,
      updateBandwidthSettings: calendarProfile.updateBandwidthSettings,
      updateMorningBriefingSettings: calendarProfile.updateMorningBriefingSettings,
      updateCurrentUserProfile: calendarProfile.updateCurrentUserProfile,
      enableNotifications: calendarProfile.enableNotifications,
    }),
    [
      enterPreviewMode,
      pushToast,
      authWorkspace.switchDemoUser,
      authWorkspace.addDemoMember,
      authWorkspace.removeDemoMember,
      authWorkspace.signInWithGoogle,
      authWorkspace.signOutGoogle,
      authWorkspace.deleteMyAccount,
      authWorkspace.joinHouseholdByCode,
      authWorkspace.rotateInviteCode,
      authWorkspace.resetDemoData,
      taskActions.createTask,
      taskActions.updateTask,
      taskActions.archiveTask,
      taskActions.deleteTask,
      taskActions.toggleTaskComplete,
      taskActions.clearCompletedToday,
      taskActions.pushTaskToTomorrow,
      taskActions.moveTaskToDate,
      taskActions.toggleSubtask,
      taskActions.setTaskActualBandwidth,
      taskActions.acceptAssignedTask,
      taskActions.declineAssignedTask,
      taskActions.reclaimDeclinedTask,
      noteListTagActions.createNote,
      noteListTagActions.updateNote,
      noteListTagActions.deleteNote,
      noteListTagActions.toggleNoteChecklistItem,
      noteListTagActions.convertNoteToTask,
      noteListTagActions.createList,
      noteListTagActions.updateList,
      noteListTagActions.deleteList,
      noteListTagActions.createNoteList,
      noteListTagActions.updateNoteList,
      noteListTagActions.deleteNoteList,
      noteListTagActions.createTag,
      noteListTagActions.deleteTag,
      noteListTagActions.importTickTickBackup,
      calendarProfile.connectGoogleCalendar,
      calendarProfile.disconnectGoogleCalendar,
      calendarProfile.syncGoogleCalendarNow,
      calendarProfile.updateSelectedCalendars,
      calendarProfile.updateTaskCalendarId,
      calendarProfile.pushTaskToCalendar,
      calendarProfile.addIcsCalendarFeed,
      calendarProfile.removeIcsCalendarFeed,
      calendarProfile.toggleIcsCalendarFeed,
      calendarProfile.syncIcsFeedsNow,
      calendarProfile.connectGoogleDrive,
      calendarProfile.disconnectGoogleDrive,
      calendarProfile.syncGoogleDriveNow,
      calendarProfile.updateGoogleDriveSettings,
      calendarProfile.toggleCalendarEventIncluded,
      calendarProfile.updateCalendarEventComplexity,
      calendarProfile.setDailyCapacityOverride,
      calendarProfile.updateThemeSettings,
      calendarProfile.updateDashboardSettings,
      calendarProfile.updateBandwidthSettings,
      calendarProfile.updateMorningBriefingSettings,
      calendarProfile.updateCurrentUserProfile,
      calendarProfile.enableNotifications,
    ]
  );

  const value = useMemo<AppStoreContextValue>(
    () => ({ ...stateValue, ...actionsValue }),
    [stateValue, actionsValue]
  );

  return (
    <AppStateContext.Provider value={stateValue}>
      <AppActionsContext.Provider value={actionsValue}>
        <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>
      </AppActionsContext.Provider>
    </AppStateContext.Provider>
  );
};

export const AppStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ToastProvider>
    <AppStoreInner>{children}</AppStoreInner>
  </ToastProvider>
);

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStoreProvider');
  return ctx;
}

export function useAppActions(): AppActionsContextValue {
  const ctx = useContext(AppActionsContext);
  if (!ctx) throw new Error('useAppActions must be used inside AppStoreProvider');
  return ctx;
}

export function useAppStore(): AppStoreContextValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppStoreProvider');
  return ctx;
}
