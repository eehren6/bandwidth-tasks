import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteUser,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  arrayRemove,
  arrayUnion,
  deleteDoc,
  deleteField,
  doc,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BandwidthSettings,
  CalendarEventItem,
  ComplexityLevel,
  DailyCapacityOverride,
  DashboardSettings,
  Household,
  MAX_WORKSPACE_MEMBERS,
  MorningBriefingSettings,
  Note,
  RecurrenceEditScope,
  Tag,
  Task,
  TaskList,
  ThemeSettings,
  UserProfile,
} from '../types/models';
import { createSeedData, deriveInitials, HouseholdStateSnapshot } from './seedData';
import { applyMaterialYouTheme } from '../lib/theme';
import { sortTaskLists } from '../lib/taskSorting';
import {
  applyRecurringTaskDelete,
  applyRecurringTaskUpdate,
  applyTaskUpdate,
  buildAcceptedTaskPatch,
  buildDeclinedTaskPatch,
  buildRecurringOccurrenceId,
  completeOrReopenTask,
} from '../lib/taskTransitions';
import { getNextOccurrenceDate } from '../lib/recurrence';
import { getTodayString, getTomorrowString } from '../lib/dateUtils';
import { TickTickImportPreview } from '../lib/ticktickImport';
import {
  getFirebaseAuth,
  getFirebaseDb,
  getFirebaseFunctions,
  getGoogleProvider,
  isFirebaseConfigured,
} from '../lib/firebase';
import { clearAndroidNativeState, isNativeAndroid, openExternalUrl } from '../lib/androidBridge';
import { registerPushToken, showLocalBrowserNotification } from '../lib/notifications';
import {
  clearStoredCalendarToken,
  disconnectServerGoogleCalendar,
  getBrowserTimeZone,
  getStoredCalendarToken,
  pushSingleTaskToServerCalendar,
  requestGoogleCalendarAccessToken,
  runTwoWayGoogleCalendarSync,
  startServerGoogleCalendarOAuth,
  syncServerGoogleCalendar,
} from '../lib/googleCalendar';
import {
  ACTIVE_USER_KEY,
  buildChangedFieldsPatch,
  createDefaultUserProfile,
  createEmptyLiveSnapshot,
  flattenNestedPatch,
  loadDemoSnapshot,
  makeId,
  MEMBER_COLORS,
  mergeReminderSentState,
  STORAGE_KEY,
  stripUndefined,
} from './storeHelpers';
import { ToastProvider, useToastActions } from './toastContext';
import { useFirestoreSubscriptions } from './useFirestoreSubscriptions';
import { useTaskAlertEffects } from './useTaskAlertEffects';
import { buildTickTickImportRecords } from './ticktickStoreImport';

export type { ToastNotice } from './toastContext';

export interface AppStoreContextValue {
  mode: 'demo' | 'firebase';
  firebaseReady: boolean;
  firebaseUser: FirebaseUser | null;
  authLoading: boolean;
  tasksHydrated: boolean;
  needsLogin: boolean;
  enterPreviewMode: () => void;
  household: Household;
  currentUser: UserProfile;
  otherMembers: UserProfile[];
  visibleOtherMembers: UserProfile[];
  allMembers: UserProfile[];
  visibleLists: TaskList[];
  visibleTasks: Task[];
  pendingAssignedTasks: Task[];
  declinedAssignedTasks: Task[];
  visibleNotes: Note[];
  tags: Tag[];
  calendarEvents: CalendarEventItem[];
  dailyOverrides: DailyCapacityOverride[];
  pushToast: (message: string, actionLabel?: string, onAction?: () => void) => void;

  // Workspace members (up to 5) & auth
  switchDemoUser: (uid: string) => void;
  addDemoMember: (displayName: string, email: string) => boolean;
  removeDemoMember: (uid: string) => void;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  deleteMyAccount: () => Promise<{ ok: boolean; error?: string }>;
  joinHouseholdByCode: (code: string) => Promise<boolean>;
  resetDemoData: () => void;

  // Task CRUD & assignment actions
  createTask: (input: Partial<Task> & { title: string }) => Task;
  updateTask: (taskId: string, patch: Partial<Task>, scope?: RecurrenceEditScope) => void;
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
  convertNoteToTask: (noteId: string) => Task | null;

  // Lists & Tags
  createList: (input: Omit<TaskList, 'id' | 'householdId' | 'ownerId' | 'order'>) => TaskList;
  updateList: (listId: string, patch: Partial<TaskList>) => void;
  deleteList: (listId: string) => void;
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
  calendarConnected: boolean;
  calendarSyncing: boolean;
  lastCalendarSyncAt: string | null;
  connectGoogleCalendar: () => Promise<boolean>;
  disconnectGoogleCalendar: () => void;
  syncGoogleCalendarNow: (interactive?: boolean) => Promise<boolean>;
  updateSelectedCalendars: (calendarIds: string[]) => Promise<void>;
  updateTaskCalendarId: (calendarId: string) => Promise<void>;
  pushTaskToCalendar: (taskId: string) => Promise<boolean>;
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

const AppStoreContext = createContext<AppStoreContextValue | null>(null);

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
  const [calendarSyncing, setCalendarSyncing] = useState<boolean>(false);
  const [calendarTokenVersion, setCalendarTokenVersion] = useState<number>(0);
  const [lastCalendarSyncAt, setLastCalendarSyncAt] = useState<string | null>(null);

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

  useTaskAlertEffects({
    tasksHydrated,
    currentUserUid: currentUser.uid,
    pendingAssignedTasks,
    visibleTasks,
    users: snapshot.users,
    pushToast,
  });

  const visibleNotes = useMemo(() => {
    return snapshot.notes
      .filter((n) => !n.isPrivate || n.ownerId === currentUser.uid)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [snapshot.notes, currentUser.uid]);

  const syncDoc = useCallback(
    (colName: string, docId: string, data: unknown) => {
      if (!isLiveFirebase) return;
      const db = getFirebaseDb();
      if (!db) return;
      const cleanData = stripUndefined(data as Record<string, unknown>);
      setDoc(doc(db, colName, docId), cleanData, { merge: true }).catch((err) => {
        console.error(`Firestore sync failed (${colName}/${docId}):`, err);
        pushToast(`Sync error saving to ${colName} — check connection/permissions`);
      });
    },
    [isLiveFirebase, pushToast]
  );

  const patchDoc = useCallback(
    (colName: string, docId: string, patch: Record<string, unknown>) => {
      if (!isLiveFirebase) return;
      const db = getFirebaseDb();
      if (!db) return;
      const cleanPatch = stripUndefined(patch);
      if (Object.keys(cleanPatch).length === 0) return;
      updateDoc(doc(db, colName, docId), cleanPatch).catch((err) => {
        console.error(`Firestore patch failed (${colName}/${docId}):`, err);
        pushToast(`Sync error saving to ${colName} — check connection/permissions`);
      });
    },
    [isLiveFirebase, pushToast]
  );

  const removeDoc = useCallback(
    (colName: string, docId: string) => {
      if (!isLiveFirebase) return;
      const db = getFirebaseDb();
      if (!db) return;
      deleteDoc(doc(db, colName, docId)).catch((err) => {
        console.error(`Firestore delete failed (${colName}/${docId}):`, err);
      });
    },
    [isLiveFirebase]
  );

  const switchDemoUser = useCallback(
    (uid: string) => {
      setDemoUid(uid);
      try {
        localStorage.setItem(ACTIVE_USER_KEY, uid);
      } catch {
        // ignore
      }
      const target = snapshotRef.current.users[uid];
      if (target) {
        pushToast(`Switched preview account to ${target.displayName}`);
      }
    },
    [pushToast]
  );

  const addDemoMember = useCallback(
    (displayName: string, email: string): boolean => {
      const trimmedName = displayName.trim();
      const trimmedEmail = email.trim();
      if (!trimmedName) return false;
      if (allMembers.length >= MAX_WORKSPACE_MEMBERS) {
        pushToast(`Workspaces support up to ${MAX_WORKSPACE_MEMBERS} members`);
        return false;
      }
      const uid = makeId('user');
      const color = MEMBER_COLORS[allMembers.length % MEMBER_COLORS.length];
      const newMember = createDefaultUserProfile({
        uid,
        displayName: trimmedName,
        email: trimmedEmail || `${trimmedName.toLowerCase().replace(/\s+/g, '')}@gmail.com`,
        householdId: activeHouseholdId,
        avatarColor: color,
        shareTasksWithGroup: true,
      });
      setSnapshot((prev) => ({
        ...prev,
        household: {
          ...prev.household,
          memberUids: [...prev.household.memberUids, uid],
          memberEmails: [...prev.household.memberEmails, newMember.email],
        },
        users: { ...prev.users, [uid]: newMember },
      }));
      pushToast(`Added ${trimmedName} to workspace (${allMembers.length + 1}/${MAX_WORKSPACE_MEMBERS})`);
      return true;
    },
    [allMembers.length, activeHouseholdId, pushToast]
  );

  const removeDemoMember = useCallback(
    (uid: string) => {
      if (uid === currentUser.uid) return;
      const target = snapshotRef.current.users[uid];
      setSnapshot((prev) => {
        const nextUsers = { ...prev.users };
        delete nextUsers[uid];
        return {
          ...prev,
          household: {
            ...prev.household,
            memberUids: prev.household.memberUids.filter((id) => id !== uid),
            memberEmails: prev.household.memberEmails.filter((e) => e !== target?.email),
          },
          users: nextUsers,
        };
      });
      if (target) pushToast(`Removed ${target.displayName} from workspace`);
    },
    [currentUser.uid, pushToast]
  );

  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) {
      pushToast('Add your Firebase keys in .env.local to enable Google Sign-In');
      return;
    }
    try {
      if (isNativeAndroid()) {
        const result = await FirebaseAuthentication.signInWithGoogle();
        const idToken = result.credential?.idToken;
        if (!idToken) {
          throw new Error('Google Sign-In did not return an ID token');
        }
        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
        pushToast('Signed in with Google');
        return;
      }
      await signInWithPopup(auth, getGoogleProvider());
      pushToast('Signed in with Google');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        !isNativeAndroid() &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/popup-closed-by-user' ||
          code === 'auth/cancelled-popup-request')
      ) {
        await signInWithRedirect(auth, getGoogleProvider());
      } else {
        const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
        pushToast(msg);
      }
    }
  }, [pushToast]);

  const signOutGoogle = useCallback(async () => {
    clearStoredCalendarToken();
    setCalendarTokenVersion((v) => v + 1);
    if (isNativeAndroid()) {
      await clearAndroidNativeState();
      await FirebaseAuthentication.signOut().catch(() => {
        // Ignore if not signed in natively
      });
    }
    const auth = getFirebaseAuth();
    if (auth) await firebaseSignOut(auth);
    setPreviewOverride(false);
    setSnapshot(createEmptyLiveSnapshot());
    pushToast('Signed out');
  }, [pushToast]);

  const deleteMyAccount = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    clearStoredCalendarToken();
    setCalendarTokenVersion((v) => v + 1);

    if (!isLiveFirebase || !firebaseUser) {
      setSnapshot(createSeedData());
      setDemoUid('user-alex');
      pushToast('Preview data cleared');
      return { ok: true };
    }

    const uid = firebaseUser.uid;
    const email = firebaseUser.email || '';

    // 1. Prefer Blaze server-side atomic deletion when Cloud Functions are deployed
    const fns = getFirebaseFunctions();
    if (fns) {
      try {
        const callable = httpsCallable<Record<string, never>, { ok: boolean }>(
          fns,
          'deleteUserAccount'
        );
        const res = await callable({});
        if (res.data?.ok) {
          if (isNativeAndroid()) {
            await clearAndroidNativeState();
            await FirebaseAuthentication.signOut().catch(() => undefined);
          }
          const auth = getFirebaseAuth();
          if (auth) await firebaseSignOut(auth).catch(() => undefined);
          setPreviewOverride(false);
          setSnapshot(createEmptyLiveSnapshot());
          pushToast('Your account and data have been permanently deleted');
          return { ok: true };
        }
      } catch (err) {
        console.warn('Cloud Function deleteUserAccount unavailable, using client cleanup:', err);
      }
    }

    // 2. Spark-compatible client deletion flow — always re-authenticate BEFORE deleting any Firestore data
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const msg = 'You appear to be offline. Reconnect to the internet before deleting your account.';
      pushToast(msg);
      return { ok: false, error: msg };
    }

    const db = getFirebaseDb();
    const auth = getFirebaseAuth();
    const currentSnap = snapshotRef.current;
    try {
      if (auth?.currentUser) {
        if (isNativeAndroid()) {
          const nativeRes = await FirebaseAuthentication.signInWithGoogle();
          const idToken = nativeRes.credential?.idToken;
          if (!idToken) {
            throw new Error('Could not verify your Google sign-in. Account was not deleted.');
          }
          await reauthenticateWithCredential(
            auth.currentUser,
            GoogleAuthProvider.credential(idToken)
          );
        } else {
          await reauthenticateWithPopup(auth.currentUser, getGoogleProvider());
        }
      }

      if (db) {
        const deletePromises: Promise<unknown>[] = [];
        const isSolo = currentSnap.household.memberUids.filter((id) => id !== uid).length === 0;

        for (const ov of currentSnap.dailyOverrides) {
          if (ov.uid === uid) {
            deletePromises.push(deleteDoc(doc(db, 'dailyOverrides', ov.id)));
          }
        }
        for (const ev of currentSnap.calendarEvents) {
          if (ev.uid === uid) {
            deletePromises.push(deleteDoc(doc(db, 'calendarEvents', ev.id)));
          }
        }

        if (isSolo) {
          for (const t of currentSnap.tasks) {
            deletePromises.push(deleteDoc(doc(db, 'tasks', t.id)));
          }
          for (const l of currentSnap.lists) {
            deletePromises.push(deleteDoc(doc(db, 'lists', l.id)));
          }
          for (const n of currentSnap.notes) {
            deletePromises.push(deleteDoc(doc(db, 'notes', n.id)));
          }
          for (const tag of currentSnap.tags) {
            deletePromises.push(deleteDoc(doc(db, 'tags', tag.id)));
          }
          if (currentSnap.household.id) {
            deletePromises.push(deleteDoc(doc(db, 'households', currentSnap.household.id)));
          }
        } else {
          const remainingUids = currentSnap.household.memberUids.filter((id) => id !== uid);
          const remainingEmails = currentSnap.household.memberEmails.filter((e) => e !== email);
          const fallbackUid = remainingUids[0];
          const nowIso = new Date().toISOString();

          for (const t of currentSnap.tasks) {
            if (t.ownerId === uid && t.isPrivate) {
              deletePromises.push(deleteDoc(doc(db, 'tasks', t.id)));
            } else if (!t.isPrivate && t.assigneeId === uid && fallbackUid) {
              deletePromises.push(
                updateDoc(doc(db, 'tasks', t.id), {
                  assigneeId: fallbackUid,
                  updatedAt: nowIso,
                })
              );
            }
          }
          for (const l of currentSnap.lists) {
            if (l.ownerId === uid && l.isPrivate) {
              deletePromises.push(deleteDoc(doc(db, 'lists', l.id)));
            }
          }
          for (const n of currentSnap.notes) {
            if (n.ownerId === uid && n.isPrivate) {
              deletePromises.push(deleteDoc(doc(db, 'notes', n.id)));
            }
          }
          deletePromises.push(
            updateDoc(doc(db, 'households', currentSnap.household.id), {
              memberUids: remainingUids,
              memberEmails: remainingEmails,
            })
          );
        }

        deletePromises.push(deleteDoc(doc(db, 'users', uid)));
        const settled = await Promise.allSettled(deletePromises);
        const failed = settled.filter((r) => r.status === 'rejected');
        if (failed.length > 0) {
          console.warn(`Account cleanup had ${failed.length} failed document operations`);
        }
      }

      if (auth?.currentUser) {
        await deleteUser(auth.currentUser);
      }
      if (isNativeAndroid()) {
        await clearAndroidNativeState();
        await FirebaseAuthentication.signOut().catch(() => undefined);
      }
      setPreviewOverride(false);
      setSnapshot(createEmptyLiveSnapshot());
      pushToast('Your account and data have been permanently deleted');
      return { ok: true };
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        const msg =
          'For security, Google requires a fresh sign-in before deleting your account. Please sign out, sign back in, and try again.';
        pushToast(msg);
        return { ok: false, error: msg };
      }
      const msg = err instanceof Error ? err.message : 'Could not delete account right now';
      pushToast(msg);
      return { ok: false, error: msg };
    }
  }, [firebaseUser, isLiveFirebase, pushToast]);

  const joinHouseholdByCode = useCallback(
    async (code: string): Promise<boolean> => {
      const trimmed = code.trim().toUpperCase();
      if (!trimmed) return false;
      if (!isLiveFirebase || !firebaseUser) {
        pushToast(`Preview mode is active — add up to ${MAX_WORKSPACE_MEMBERS} members below!`);
        return true;
      }
      const functions = getFirebaseFunctions();
      if (!functions) {
        pushToast('Workspace service unavailable — please check your connection');
        return false;
      }
      try {
        const joinFn = httpsCallable<
          { inviteCode: string },
          { ok: boolean; householdId: string; workspaceName?: string }
        >(functions, 'joinWorkspaceByCode');
        const res = await joinFn({ inviteCode: trimmed });
        pushToast(`Joined "${res.data?.workspaceName || 'workspace'}"!`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not join workspace with that code';
        pushToast(msg);
        return false;
      }
    },
    [isLiveFirebase, firebaseUser, pushToast]
  );

  const resetDemoData = useCallback(() => {
    const fresh = createSeedData();
    setSnapshot(fresh);
    setDemoUid('user-alex');
    pushToast('Reset workspace to fresh sample data');
  }, [pushToast]);

  const createTask = useCallback(
    (input: Partial<Task> & { title: string }): Task => {
      const now = new Date().toISOString();
      const targetListId = input.listId || visibleLists[0]?.id || 'list-household';
      const targetList = snapshotRef.current.lists.find((l) => l.id === targetListId);
      const requestedAssignee = input.assigneeId || currentUser.uid;
      const isAssignedToOther = requestedAssignee !== currentUser.uid;

      const isPrivate = isAssignedToOther
        ? false
        : input.isPrivate ?? targetList?.isPrivate ?? false;

      const task: Task = {
        id: makeId('task'),
        householdId: activeHouseholdId,
        listId: targetListId,
        isPrivate,
        ownerId: currentUser.uid,
        assigneeId: isPrivate ? currentUser.uid : requestedAssignee,
        sharedAssigneeIds: input.sharedAssigneeIds,
        assignmentStatus: isAssignedToOther ? 'pending' : 'accepted',
        assignedByUid: isAssignedToOther ? currentUser.uid : null,
        declineReason: null,
        watcherUids: input.watcherUids,
        title: input.title.trim(),
        notes: input.notes || '',
        attachments: input.attachments || [],
        tagIds: input.tagIds || [],
        subtasks: input.subtasks || [],
        status: input.status || 'todo',
        isSomeday: Boolean(input.isSomeday),
        scheduledDate: input.isSomeday
          ? null
          : input.scheduledDate === undefined
            ? getTodayString()
            : input.scheduledDate,
        scheduledTime: input.isSomeday ? null : input.scheduledTime ?? null,
        durationMinutes: input.durationMinutes ?? null,
        complexity: input.complexity ?? null,
        priority: input.priority ?? 'none',
        bandwidthOverridePct: input.bandwidthOverridePct ?? null,
        actualBandwidthPct: null,
        recurrence: input.recurrence ?? null,
        recurrenceSeriesId: input.recurrence
          ? input.recurrenceSeriesId || makeId('series')
          : input.recurrenceSeriesId ?? null,
        reminders: input.reminders || [],
        googleCalendarEventId: null,
        gmailSource: input.gmailSource ?? null,
        completedAt: input.completedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };

      setSnapshot((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
      syncDoc('tasks', task.id, task);

      if (isAssignedToOther) {
        const assignee = snapshotRef.current.users[task.assigneeId];
        pushToast(`Sent task to ${assignee?.displayName || 'member'} (awaiting acceptance)`);
      }

      return task;
    },
    [visibleLists, activeHouseholdId, currentUser.uid, syncDoc, pushToast]
  );

  const updateTask = useCallback(
    (taskId: string, patch: Partial<Task>, scope?: RecurrenceEditScope) => {
      const now = new Date().toISOString();
      const allTasks = snapshotRef.current.tasks;
      const existing = allTasks.find((t) => t.id === taskId);
      if (!existing) return;

      if (scope) {
        const { updatedTasks, createdTasks, reassignedToOther, nextAssignee, targetTitle } =
          applyRecurringTaskUpdate(
            allTasks,
            taskId,
            patch,
            scope,
            currentUser.uid,
            getTodayString(),
            now,
            () => makeId('task'),
            () => makeId('series')
          );

        const updatedById = new Map(updatedTasks.map((t) => [t.id, t]));
        setSnapshot((prev) => ({
          ...prev,
          tasks: [...createdTasks, ...prev.tasks.map((t) => updatedById.get(t.id) ?? t)],
        }));

        const existingById = new Map(allTasks.map((t) => [t.id, t]));
        updatedTasks.forEach((t) => {
          const prevTask = existingById.get(t.id);
          if (!prevTask) {
            syncDoc('tasks', t.id, t);
            return;
          }
          const fieldPatch = buildChangedFieldsPatch(
            prevTask,
            t,
            new Set(['googleCalendarEventId', 'googleCalendarSyncedAt'])
          );
          if (prevTask.sharedAssigneeIds && !t.sharedAssigneeIds) {
            fieldPatch.sharedAssigneeIds = deleteField();
          }
          patchDoc('tasks', t.id, fieldPatch);
        });
        createdTasks.forEach((t) => syncDoc('tasks', t.id, t));

        if (reassignedToOther) {
          const target = snapshotRef.current.users[nextAssignee];
          pushToast(`Assigned "${targetTitle}" to ${target?.displayName || 'member'}`);
        } else if (scope === 'this' && createdTasks.length > 0 && createdTasks[0].scheduledDate) {
          pushToast(
            `Updated this occurrence — next repeat scheduled for ${createdTasks[0].scheduledDate}`
          );
        } else if (scope === 'all' && updatedTasks.length > 1) {
          pushToast(`Updated all ${updatedTasks.length} instances of "${targetTitle}"`);
        } else if (scope === 'following' && updatedTasks.length > 1) {
          pushToast(`Updated this and ${updatedTasks.length - 1} following occurrences`);
        }
        return;
      }

      const mergedRemindersPatch =
        patch.reminders !== undefined
          ? { reminders: mergeReminderSentState(existing.reminders || [], patch.reminders) }
          : {};
      const effectivePatch: Partial<Task> = {
        ...patch,
        ...mergedRemindersPatch,
        ...(!existing.recurrence &&
        patch.recurrence &&
        !existing.recurrenceSeriesId &&
        !patch.recurrenceSeriesId
          ? { recurrenceSeriesId: makeId('series') }
          : {}),
      };

      const { updated, reassignedToOther, nextAssignee } = applyTaskUpdate(
        existing,
        effectivePatch,
        currentUser.uid,
        now
      );

      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? updated : t)),
      }));

      const fieldPatch = buildChangedFieldsPatch(
        existing,
        updated,
        new Set(['googleCalendarEventId', 'googleCalendarSyncedAt'])
      );
      if (existing.sharedAssigneeIds && !updated.sharedAssigneeIds) {
        fieldPatch.sharedAssigneeIds = deleteField();
      }
      patchDoc('tasks', taskId, fieldPatch);
      if (reassignedToOther) {
        const target = snapshotRef.current.users[nextAssignee];
        pushToast(`Assigned "${updated.title}" to ${target?.displayName || 'member'}`);
      }
    },
    [currentUser.uid, syncDoc, patchDoc, pushToast]
  );

  const acceptAssignedTask = useCallback(
    (taskId: string, keepAssignerAsWatcher = false) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const { patch, addedWatcherUid } = buildAcceptedTaskPatch(
        target,
        currentUser.uid,
        keepAssignerAsWatcher
      );

      updateTask(taskId, patch);

      if (addedWatcherUid) {
        const sender = snapshotRef.current.users[addedWatcherUid];
        pushToast(`Task accepted — ${sender?.displayName || 'assigner'} will be notified when done`);
      } else {
        pushToast('Task accepted and added to your schedule');
      }
    },
    [currentUser.uid, updateTask, pushToast]
  );

  const declineAssignedTask = useCallback(
    (taskId: string, reason?: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const { patch, undoPatch, returnToUid } = buildDeclinedTaskPatch(
        target,
        currentUser.uid,
        currentUser.displayName,
        reason
      );
      const sender = snapshotRef.current.users[returnToUid];

      updateTask(taskId, patch);

      pushToast(
        `Declined "${target.title}" — returned to ${sender?.displayName || 'sender'}`,
        'Undo',
        () => {
          updateTask(taskId, undoPatch);
        }
      );
    },
    [currentUser.uid, currentUser.displayName, updateTask, pushToast]
  );

  const reclaimDeclinedTask = useCallback(
    (taskId: string) => {
      updateTask(taskId, {
        assignmentStatus: 'accepted',
        declineReason: null,
        declinedByUid: null,
      });
      pushToast('Added task back to your schedule');
    },
    [updateTask, pushToast]
  );

  const clearCompletedToday = useCallback(
    (taskIds: string[]) => {
      if (taskIds.length === 0) return;
      const now = new Date().toISOString();
      const idSet = new Set(taskIds);
      const updatedTasks: Task[] = [];
      for (const t of snapshotRef.current.tasks) {
        if (idSet.has(t.id)) {
          updatedTasks.push({ ...t, clearedFromTodayAt: now, updatedAt: now });
        }
      }
      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          idSet.has(t.id) ? { ...t, clearedFromTodayAt: now, updatedAt: now } : t
        ),
      }));
      updatedTasks.forEach((u) =>
        patchDoc('tasks', u.id, { clearedFromTodayAt: now, updatedAt: now })
      );

      pushToast(
        `Cleared ${taskIds.length} completed ${taskIds.length === 1 ? 'task' : 'tasks'} from Today`,
        'Undo',
        () => {
          const restoreAt = new Date().toISOString();
          const restoredIds = snapshotRef.current.tasks
            .filter((t) => idSet.has(t.id))
            .map((t) => t.id);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) =>
              idSet.has(t.id) ? { ...t, clearedFromTodayAt: null, updatedAt: restoreAt } : t
            ),
          }));
          restoredIds.forEach((id) =>
            patchDoc('tasks', id, { clearedFromTodayAt: null, updatedAt: restoreAt })
          );
        }
      );
    },
    [patchDoc, pushToast]
  );

  const deleteTask = useCallback(
    (taskId: string, scope?: RecurrenceEditScope) => {
      const allTasks = snapshotRef.current.tasks;
      const existing = allTasks.find((t) => t.id === taskId);
      if (!existing) return;

      if (scope) {
        const now = new Date().toISOString();
        const { deletedTasks, updatedTasks, createdTasks } = applyRecurringTaskDelete(
          allTasks,
          taskId,
          scope,
          currentUser.uid,
          getTodayString(),
          now,
          () => makeId('task'),
          () => makeId('series')
        );

        const deletedIds = new Set(deletedTasks.map((t) => t.id));
        const updatedById = new Map(updatedTasks.map((t) => [t.id, t]));
        const previousById = new Map(
          updatedTasks
            .map((u) => allTasks.find((orig) => orig.id === u.id))
            .filter((t): t is Task => Boolean(t))
            .map((t) => [t.id, t])
        );
        const createdIds = new Set(createdTasks.map((t) => t.id));

        setSnapshot((prev) => ({
          ...prev,
          tasks: [
            ...createdTasks,
            ...prev.tasks
              .filter((t) => !deletedIds.has(t.id))
              .map((t) => updatedById.get(t.id) ?? t),
          ],
        }));

        deletedTasks.forEach((t) => removeDoc('tasks', t.id));
        const existingById = new Map(allTasks.map((t) => [t.id, t]));
        updatedTasks.forEach((t) => {
          const prevTask = existingById.get(t.id);
          if (!prevTask) {
            syncDoc('tasks', t.id, t);
            return;
          }
          const fieldPatch = buildChangedFieldsPatch(
            prevTask,
            t,
            new Set(['googleCalendarEventId', 'googleCalendarSyncedAt'])
          );
          if (prevTask.sharedAssigneeIds && !t.sharedAssigneeIds) {
            fieldPatch.sharedAssigneeIds = deleteField();
          }
          patchDoc('tasks', t.id, fieldPatch);
        });
        createdTasks.forEach((t) => syncDoc('tasks', t.id, t));

        const toastMessage =
          scope === 'this' && createdTasks.length > 0 && createdTasks[0].scheduledDate
            ? `Skipped "${existing.title}" — next repeat on ${createdTasks[0].scheduledDate}`
            : scope === 'all' && deletedTasks.length > 1
            ? `Deleted all ${deletedTasks.length} instances of "${existing.title}"`
            : scope === 'following'
            ? `Deleted "${existing.title}" and all following occurrences`
            : `Deleted "${existing.title}"`;

        pushToast(toastMessage, 'Undo', () => {
          setSnapshot((prev) => ({
            ...prev,
            tasks: [
              ...deletedTasks,
              ...prev.tasks
                .filter((t) => !createdIds.has(t.id))
                .map((t) => previousById.get(t.id) ?? t),
            ],
          }));
          createdTasks.forEach((t) => removeDoc('tasks', t.id));
          deletedTasks.forEach((t) => syncDoc('tasks', t.id, t));
          previousById.forEach((t) => syncDoc('tasks', t.id, t));
        });
        return;
      }

      setSnapshot((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== taskId) }));
      removeDoc('tasks', taskId);
      pushToast(`Deleted "${existing.title}"`, 'Undo', () => {
        setSnapshot((prev) => ({ ...prev, tasks: [existing, ...prev.tasks] }));
        syncDoc('tasks', existing.id, existing);
      });
    },
    [currentUser.uid, removeDoc, pushToast, syncDoc]
  );

  const toggleTaskComplete = useCallback(
    (taskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const todayStr = getTodayString();

      const { completedTask, nextRecurringTask, reopenPatch } = completeOrReopenTask(
        target,
        todayStr,
        nowIso,
        () => makeId('task')
      );

      if (reopenPatch) {
        updateTask(taskId, reopenPatch);
        // If reopening a recurring task, remove the untouched spawned next occurrence if present
        if (target.recurrence) {
          const seriesId = target.recurrenceSeriesId || target.id;
          const completedDay = target.completedAt ? target.completedAt.slice(0, 10) : todayStr;
          const spawnedDate = getNextOccurrenceDate(target.scheduledDate, completedDay, target.recurrence);
          if (spawnedDate) {
            const spawnedId = buildRecurringOccurrenceId(seriesId, spawnedDate);
            const spawned = snapshotRef.current.tasks.find((t) => t.id === spawnedId);
            if (spawned && spawned.status === 'todo' && spawned.createdAt === spawned.updatedAt) {
              setSnapshot((prev) => ({
                ...prev,
                tasks: prev.tasks.filter((t) => t.id !== spawnedId),
              }));
              removeDoc('tasks', spawnedId);
            }
          }
        }
        return;
      }
      if (!completedTask) return;

      const alreadyHasNext = Boolean(
        nextRecurringTask && snapshotRef.current.tasks.some((t) => t.id === nextRecurringTask.id)
      );

      setSnapshot((prev) => ({
        ...prev,
        tasks: [
          ...(nextRecurringTask && !alreadyHasNext ? [nextRecurringTask] : []),
          ...prev.tasks.map((t) => (t.id === taskId ? completedTask : t)),
        ],
      }));
      patchDoc(
        'tasks',
        completedTask.id,
        buildChangedFieldsPatch(
          target,
          completedTask,
          new Set(['googleCalendarEventId', 'googleCalendarSyncedAt'])
        )
      );
      if (nextRecurringTask) {
        if (isLiveFirebase) {
          const db = getFirebaseDb();
          if (db) {
            const nextRef = doc(db, 'tasks', nextRecurringTask.id);
            const cleanNext = stripUndefined(nextRecurringTask as unknown as Record<string, unknown>);
            runTransaction(db, async (tx) => {
              const existingSnap = await tx.get(nextRef);
              if (!existingSnap.exists()) {
                tx.set(nextRef, cleanNext);
              }
            }).catch((err) => {
              console.error('Failed creating next recurring occurrence:', err);
              syncDoc('tasks', nextRecurringTask.id, nextRecurringTask);
            });
          }
        }
        pushToast(`Completed! Next occurrence scheduled for ${nextRecurringTask.scheduledDate}`);
      } else {
        pushToast(`Completed "${target.title}"`, 'Undo', () => {
          updateTask(taskId, {
            status: 'todo',
            completedAt: null,
            clearedFromTodayAt: null,
            actualBandwidthPct: null,
          });
        });
      }
    },
    [isLiveFirebase, syncDoc, patchDoc, removeDoc, pushToast, updateTask]
  );

  const pushTaskToTomorrow = useCallback(
    (taskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const base =
        target.scheduledDate && target.scheduledDate >= getTodayString()
          ? target.scheduledDate
          : getTodayString();
      const nextDay = getTomorrowString(base);
      const prevDate = target.scheduledDate;
      updateTask(taskId, { scheduledDate: nextDay });
      pushToast(`Pushed "${target.title}" to tomorrow`, 'Undo', () => {
        updateTask(taskId, { scheduledDate: prevDate });
      });
    },
    [updateTask, pushToast]
  );

  const moveTaskToDate = useCallback(
    (taskId: string, dateStr: string) => {
      updateTask(taskId, { scheduledDate: dateStr });
    },
    [updateTask]
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const subtasks = target.subtasks.map((st) =>
        st.id === subtaskId ? { ...st, done: !st.done } : st
      );
      updateTask(taskId, { subtasks });
    },
    [updateTask]
  );

  const setTaskActualBandwidth = useCallback(
    (taskId: string, actualPct: number | null) => {
      updateTask(taskId, { actualBandwidthPct: actualPct });
    },
    [updateTask]
  );

  const createNote = useCallback(
    (input: Partial<Note> & { title: string }): Note => {
      const now = new Date().toISOString();
      const note: Note = {
        id: makeId('note'),
        householdId: activeHouseholdId,
        ownerId: currentUser.uid,
        assignedUserIds: input.assignedUserIds || [],
        isPrivate: input.isPrivate ?? false,
        pinned: input.pinned ?? false,
        title: input.title.trim() || 'Untitled Note',
        content: input.content || '',
        color: input.color ?? null,
        tagIds: input.tagIds || [],
        checklist: input.checklist || [],
        attachments: input.attachments || [],
        customFields: input.customFields || [],
        createdAt: now,
        updatedAt: now,
      };
      setSnapshot((prev) => ({ ...prev, notes: [note, ...prev.notes] }));
      syncDoc('notes', note.id, note);
      return note;
    },
    [activeHouseholdId, currentUser.uid, syncDoc]
  );

  const updateNote = useCallback(
    (noteId: string, patch: Partial<Note>) => {
      const existing = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: Note = { ...existing, ...patch, updatedAt: now };
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === noteId ? updated : n)),
      }));
      patchDoc('notes', noteId, buildChangedFieldsPatch(existing, updated));
    },
    [patchDoc]
  );

  const deleteNote = useCallback(
    (noteId: string) => {
      const existing = snapshotRef.current.notes.find((n) => n.id === noteId);
      setSnapshot((prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }));
      removeDoc('notes', noteId);
      if (existing) {
        pushToast(`Deleted note "${existing.title}"`, 'Undo', () => {
          setSnapshot((prev) => ({ ...prev, notes: [existing, ...prev.notes] }));
          syncDoc('notes', existing.id, existing);
        });
      }
    },
    [removeDoc, pushToast, syncDoc]
  );

  const toggleNoteChecklistItem = useCallback(
    (noteId: string, itemId: string) => {
      const target = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!target) return;
      const checklist = target.checklist.map((item) =>
        item.id === itemId ? { ...item, done: !item.done } : item
      );
      updateNote(noteId, { checklist });
    },
    [updateNote]
  );

  const convertNoteToTask = useCallback(
    (noteId: string): Task | null => {
      const note = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!note) return null;
      const fieldNotes = note.customFields.map((f) => `${f.label}: ${f.value}`).join('\n');
      const combinedNotes = [note.content, fieldNotes].filter(Boolean).join('\n\n');
      const created = createTask({
        title: note.title,
        notes: combinedNotes,
        attachments: note.attachments || [],
        isPrivate: note.isPrivate,
        tagIds: note.tagIds,
        subtasks: note.checklist.map((c) => ({
          id: makeId('st'),
          title: c.text,
          done: c.done,
        })),
      });
      pushToast(`Created task "${created.title}" from note`);
      return created;
    },
    [createTask, pushToast]
  );

  const createList = useCallback(
    (input: Omit<TaskList, 'id' | 'householdId' | 'ownerId' | 'order'>): TaskList => {
      const list: TaskList = {
        ...input,
        id: makeId('list'),
        householdId: activeHouseholdId,
        ownerId: currentUser.uid,
        order: snapshotRef.current.lists.length,
      };
      setSnapshot((prev) => ({ ...prev, lists: [...prev.lists, list] }));
      syncDoc('lists', list.id, list);
      return list;
    },
    [activeHouseholdId, currentUser.uid, syncDoc]
  );

  const updateList = useCallback(
    (listId: string, patch: Partial<TaskList>) => {
      const existing = snapshotRef.current.lists.find((l) => l.id === listId);
      if (!existing) return;
      const updated: TaskList = { ...existing, ...patch };
      setSnapshot((prev) => ({
        ...prev,
        lists: prev.lists.map((l) => (l.id === listId ? updated : l)),
      }));
      patchDoc('lists', listId, buildChangedFieldsPatch(existing, updated));
    },
    [patchDoc]
  );

  const deleteList = useCallback(
    (listId: string) => {
      const fallbackId =
        visibleLists.find((l) => l.id !== listId && !l.isPrivate)?.id ||
        visibleLists.find((l) => l.id !== listId)?.id ||
        '';
      const now = new Date().toISOString();
      const affectedTaskIds = snapshotRef.current.tasks
        .filter((t) => t.listId === listId)
        .map((t) => t.id);
      setSnapshot((prev) => ({
        ...prev,
        lists: prev.lists.filter((l) => l.id !== listId),
        tasks: prev.tasks.map((t) =>
          t.listId === listId ? { ...t, listId: fallbackId, updatedAt: now } : t
        ),
      }));
      affectedTaskIds.forEach((id) =>
        patchDoc('tasks', id, { listId: fallbackId, updatedAt: now })
      );
      removeDoc('lists', listId);
    },
    [visibleLists, patchDoc, removeDoc]
  );

  const createTag = useCallback(
    (name: string, color: string): Tag => {
      const tag: Tag = {
        id: makeId('tag'),
        householdId: activeHouseholdId,
        name: name.trim(),
        color,
      };
      setSnapshot((prev) => ({ ...prev, tags: [...prev.tags, tag] }));
      syncDoc('tags', tag.id, tag);
      return tag;
    },
    [activeHouseholdId, syncDoc]
  );

  const deleteTag = useCallback(
    (tagId: string) => {
      const now = new Date().toISOString();
      const affectedTaskIds = snapshotRef.current.tasks
        .filter((t) => t.tagIds.includes(tagId))
        .map((t) => t.id);
      const affectedNoteIds = snapshotRef.current.notes
        .filter((n) => n.tagIds.includes(tagId))
        .map((n) => n.id);

      setSnapshot((prev) => ({
        ...prev,
        tags: prev.tags.filter((t) => t.id !== tagId),
        tasks: prev.tasks.map((t) =>
          t.tagIds.includes(tagId)
            ? { ...t, tagIds: t.tagIds.filter((id) => id !== tagId), updatedAt: now }
            : t
        ),
        notes: prev.notes.map((n) =>
          n.tagIds.includes(tagId)
            ? { ...n, tagIds: n.tagIds.filter((id) => id !== tagId), updatedAt: now }
            : n
        ),
      }));
      affectedTaskIds.forEach((id) =>
        patchDoc('tasks', id, { tagIds: arrayRemove(tagId), updatedAt: now })
      );
      affectedNoteIds.forEach((id) =>
        patchDoc('notes', id, { tagIds: arrayRemove(tagId), updatedAt: now })
      );
      removeDoc('tags', tagId);
    },
    [patchDoc, removeDoc]
  );

  const importTickTickBackup = useCallback(
    async (preview: TickTickImportPreview) => {
      const built = buildTickTickImportRecords({
        preview,
        existingLists: snapshotRef.current.lists,
        existingTags: snapshotRef.current.tags,
        activeHouseholdId,
        currentUserUid: currentUser.uid,
        fallbackListId: visibleLists[0]?.id || 'list-household',
        nowIso: new Date().toISOString(),
      });

      const newTaskIds = new Set(built.newTasks.map((t) => t.id));
      const newNoteIds = new Set(built.newNotes.map((n) => n.id));

      setSnapshot((prev) => ({
        ...prev,
        lists: [...prev.lists, ...built.newLists],
        tags: [...prev.tags, ...built.newTags],
        tasks: [...built.newTasks, ...prev.tasks.filter((t) => !newTaskIds.has(t.id))],
        notes: [...built.newNotes, ...prev.notes.filter((n) => !newNoteIds.has(n.id))],
      }));

      if (isLiveFirebase) {
        const db = getFirebaseDb();
        if (db) {
          const writes: Array<{ col: string; id: string; data: Record<string, unknown> }> = [
            ...built.newLists.map((l) => ({ col: 'lists', id: l.id, data: l as unknown as Record<string, unknown> })),
            ...built.newTags.map((t) => ({ col: 'tags', id: t.id, data: t as unknown as Record<string, unknown> })),
            ...built.newTasks.map((t) => ({ col: 'tasks', id: t.id, data: t as unknown as Record<string, unknown> })),
            ...built.newNotes.map((n) => ({ col: 'notes', id: n.id, data: n as unknown as Record<string, unknown> })),
          ];
          const CHUNK_SIZE = 450;
          for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
            const batch = writeBatch(db);
            for (const item of writes.slice(i, i + CHUNK_SIZE)) {
              batch.set(doc(db, item.col, item.id), stripUndefined(item.data), { merge: true });
            }
            await batch.commit();
          }
        }
      }

      pushToast(
        `Imported ${built.newTasks.length} tasks, ${built.newNotes.length} notes, and ${built.newLists.length} new lists from TickTick!`
      );

      return built.stats;
    },
    [activeHouseholdId, currentUser.uid, visibleLists, isLiveFirebase, pushToast]
  );

  const calendarConnected = useMemo(() => {
    void calendarTokenVersion;
    return (
      isLiveFirebase &&
      (Boolean(currentUser.calendarBackendConnected) || Boolean(getStoredCalendarToken(currentUser.uid)))
    );
  }, [calendarTokenVersion, isLiveFirebase, currentUser.calendarBackendConnected, currentUser.uid]);

  const effectiveLastCalendarSyncAt = lastCalendarSyncAt || currentUser.lastCalendarSyncAt || null;

  const syncGoogleCalendarNow = useCallback(
    async (interactive = false): Promise<boolean> => {
      if (!isLiveFirebase || !firebaseUser) {
        pushToast('Sign in with Google first to sync Google Calendar');
        return false;
      }
      setCalendarSyncing(true);
      try {
        // Preferred path: Blaze Cloud Function with server-side refresh token (zero popups!)
        if (currentUser.calendarBackendConnected) {
          try {
            const serverRes = await syncServerGoogleCalendar(getBrowserTimeZone());
            setLastCalendarSyncAt(serverRes.lastSyncedAt || new Date().toISOString());
            if (interactive) {
              pushToast(
                `Calendar synced (${serverRes.externalCount} events, ${serverRes.pushedCount} pushed, ${serverRes.pulledCount} updated)`
              );
            }
            return true;
          } catch (serverErr) {
            const msg = serverErr instanceof Error ? serverErr.message : '';
            if (msg.includes('CALENDAR_NOT_CONNECTED')) {
              if (interactive) {
                pushToast('Google Calendar disconnected — tap Connect to authorize again');
              }
              return false;
            }
            throw serverErr;
          }
        }

        // Fallback path: client-side session OAuth token
        let token = getStoredCalendarToken(currentUser.uid);
        if (!token) {
          if (!interactive) return false;
          token = await requestGoogleCalendarAccessToken(currentUser.uid);
          setCalendarTokenVersion((v) => v + 1);
        }

        const runWithToken = async (tok: string) =>
          runTwoWayGoogleCalendarSync({
            accessToken: tok,
            uid: currentUser.uid,
            householdId: activeHouseholdId,
            defaultComplexity: currentUser.bandwidth.defaultCalendarComplexity,
            tasks: snapshotRef.current.tasks,
            existingCalendarEvents: snapshotRef.current.calendarEvents,
          });

        let result;
        try {
          result = await runWithToken(token);
        } catch (err) {
          if (err instanceof Error && err.message === 'CALENDAR_TOKEN_EXPIRED' && interactive) {
            const refreshed = await requestGoogleCalendarAccessToken(currentUser.uid);
            setCalendarTokenVersion((v) => v + 1);
            result = await runWithToken(refreshed);
          } else {
            throw err;
          }
        }

        // Replace current user's Google Calendar external events within the synced window (preserving older 90D history)
        const inSyncWindow = (ev: CalendarEventItem) =>
          ev.date >= result.syncStartDate && ev.date <= result.syncEndDate;
        const existingMineInWindow = snapshotRef.current.calendarEvents.filter(
          (ev) => ev.uid === currentUser.uid && !ev.isAppManagedTask && inSyncWindow(ev)
        );
        const nextIds = new Set(result.externalEvents.map((ev) => ev.id));
        const removed = existingMineInWindow.filter((ev) => !nextIds.has(ev.id));

        setSnapshot((prev) => {
          const preserved = prev.calendarEvents.filter(
            (ev) => ev.uid !== currentUser.uid || Boolean(ev.isAppManagedTask) || !inSyncWindow(ev)
          );
          const nextTasks =
            result.taskPatches.length === 0
              ? prev.tasks
              : prev.tasks.map((t) => {
                  const found = result.taskPatches.find((p) => p.taskId === t.id);
                  return found ? { ...t, ...found.patch, updatedAt: new Date().toISOString() } : t;
                });
          return {
            ...prev,
            calendarEvents: [...preserved, ...result.externalEvents],
            tasks: nextTasks,
          };
        });

        removed.forEach((ev) => removeDoc('calendarEvents', ev.id));
        result.externalEvents.forEach((ev) => syncDoc('calendarEvents', ev.id, ev));
        result.taskPatches.forEach((p) => {
          const updated = snapshotRef.current.tasks.find((t) => t.id === p.taskId);
          if (updated) {
            syncDoc('tasks', p.taskId, { ...updated, ...p.patch, updatedAt: new Date().toISOString() });
          }
        });

        setLastCalendarSyncAt(new Date().toISOString());
        if (interactive) {
          pushToast(
            `Calendar synced (${result.externalEvents.length} events, ${result.pushedCount} pushed, ${result.pulledCount} updated)`
          );
        }
        return true;
      } catch (err) {
        setCalendarTokenVersion((v) => v + 1);
        const msg = err instanceof Error ? err.message : 'Google Calendar sync failed';
        if (interactive) {
          pushToast(
            msg === 'CALENDAR_TOKEN_EXPIRED'
              ? 'Google Calendar session expired — tap Sync again to reconnect'
              : msg
          );
        }
        return false;
      } finally {
        setCalendarSyncing(false);
      }
    },
    [
      isLiveFirebase,
      firebaseUser,
      currentUser.uid,
      currentUser.calendarBackendConnected,
      currentUser.bandwidth.defaultCalendarComplexity,
      activeHouseholdId,
      removeDoc,
      syncDoc,
      pushToast,
    ]
  );

  const connectGoogleCalendar = useCallback(async (): Promise<boolean> => {
    if (!isLiveFirebase || !firebaseUser) {
      pushToast('Sign in with Google first to connect Google Calendar');
      return false;
    }
    setCalendarSyncing(true);
    try {
      // Preferred path: Server-side offline OAuth (never expires, 24/7 background + real-time push)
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
      } catch (serverErr) {
        const errCode = (serverErr as { code?: string })?.code || '';
        // If server OAuth secrets aren't configured yet, fall back cleanly to client-side OAuth
        if (
          !errCode.includes('failed-precondition') &&
          !errCode.includes('not-found') &&
          !errCode.includes('unimplemented')
        ) {
          throw serverErr;
        }
      }

      // Fallback path: client-side session OAuth
      await requestGoogleCalendarAccessToken(currentUser.uid);
      setCalendarTokenVersion((v) => v + 1);
      const existingProfile = snapshotRef.current.users[currentUser.uid] || currentUser;
      const updatedProfile = { ...existingProfile, calendarSyncEnabled: true };
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [currentUser.uid]: updatedProfile },
      }));
      patchDoc('users', currentUser.uid, { calendarSyncEnabled: true });
      await syncGoogleCalendarNow(true);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not connect Google Calendar';
      pushToast(msg);
      return false;
    } finally {
      setCalendarSyncing(false);
    }
  }, [isLiveFirebase, firebaseUser, currentUser, patchDoc, syncGoogleCalendarNow, pushToast]);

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
    }));
    patchDoc('users', currentUser.uid, {
      calendarSyncEnabled: false,
      calendarBackendConnected: false,
    });
    if (isLiveFirebase) {
      void disconnectServerGoogleCalendar().catch(() => undefined);
    }
    pushToast('Disconnected Google Calendar');
  }, [isLiveFirebase, currentUser, patchDoc, pushToast]);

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
      patchDoc('users', currentUser.uid, { selectedCalendarIds: nextIds });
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
    [currentUser, isLiveFirebase, patchDoc, pushToast]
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
      patchDoc('users', currentUser.uid, { taskCalendarId: nextCalId });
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
    [currentUser, isLiveFirebase, syncDoc, pushToast]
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
    [isLiveFirebase, firebaseUser, currentUser.calendarBackendConnected, pushToast]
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

    if (!currentUser.calendarSyncEnabled || !currentUser.calendarAutoSyncOnStart) return;

    if (currentUser.calendarBackendConnected || getStoredCalendarToken(currentUser.uid)) {
      void syncGoogleCalendarNow(false);
    } else {
      pushToast('Google Calendar session expired — tap Sync to reconnect');
    }
  }, [
    isLiveFirebase,
    firebaseUser,
    tasksHydrated,
    currentUser.uid,
    currentUser.calendarSyncEnabled,
    currentUser.calendarAutoSyncOnStart,
    currentUser.calendarBackendConnected,
    syncGoogleCalendarNow,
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
      patchDoc('calendarEvents', eventId, { excludeFromBandwidth: nextExcluded });
    },
    [patchDoc]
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
      patchDoc('calendarEvents', eventId, { complexity });
    },
    [patchDoc]
  );

  const setDailyCapacityOverride = useCallback(
    (dateStr: string, capacityPct: number | null, label = 'Custom capacity') => {
      const overrideId = `${currentUser.uid}_${dateStr}`;
      if (capacityPct === null) {
        setSnapshot((prev) => ({
          ...prev,
          dailyOverrides: prev.dailyOverrides.filter((o) => o.id !== overrideId),
        }));
        removeDoc('dailyOverrides', overrideId);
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
      syncDoc('dailyOverrides', overrideId, item);
      pushToast(`${label} set to ${item.capacityPct}%`);
    },
    [currentUser.uid, activeHouseholdId, removeDoc, syncDoc, pushToast]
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
      patchDoc('users', currentUser.uid, serverPatch);
    },
    [isLiveFirebase, currentUser, patchDoc]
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

  const value = useMemo<AppStoreContextValue>(
    () => ({
      mode: isLiveFirebase ? 'firebase' : 'demo',
      firebaseReady: isFirebaseConfigured,
      firebaseUser,
      authLoading,
      tasksHydrated,
      needsLogin,
      enterPreviewMode,
      household: snapshot.household,
      currentUser,
      otherMembers,
      visibleOtherMembers,
      allMembers,
      visibleLists,
      visibleTasks,
      pendingAssignedTasks,
      declinedAssignedTasks,
      visibleNotes,
      tags: snapshot.tags,
      calendarEvents: snapshot.calendarEvents,
      dailyOverrides: snapshot.dailyOverrides,
      pushToast,
      switchDemoUser,
      addDemoMember,
      removeDemoMember,
      signInWithGoogle,
      signOutGoogle,
      deleteMyAccount,
      joinHouseholdByCode,
      resetDemoData,
      createTask,
      updateTask,
      deleteTask,
      toggleTaskComplete,
      clearCompletedToday,
      pushTaskToTomorrow,
      moveTaskToDate,
      toggleSubtask,
      setTaskActualBandwidth,
      acceptAssignedTask,
      declineAssignedTask,
      reclaimDeclinedTask,
      createNote,
      updateNote,
      deleteNote,
      toggleNoteChecklistItem,
      convertNoteToTask,
      createList,
      updateList,
      deleteList,
      createTag,
      deleteTag,
      importTickTickBackup,
      calendarConnected,
      calendarSyncing,
      lastCalendarSyncAt: effectiveLastCalendarSyncAt,
      connectGoogleCalendar,
      disconnectGoogleCalendar,
      syncGoogleCalendarNow,
      updateSelectedCalendars,
      updateTaskCalendarId,
      pushTaskToCalendar,
      toggleCalendarEventIncluded,
      updateCalendarEventComplexity,
      setDailyCapacityOverride,
      updateThemeSettings,
      updateDashboardSettings,
      updateBandwidthSettings,
      updateMorningBriefingSettings,
      updateCurrentUserProfile,
      enableNotifications,
    }),
    [
      isLiveFirebase,
      firebaseUser,
      authLoading,
      tasksHydrated,
      needsLogin,
      enterPreviewMode,
      snapshot.household,
      currentUser,
      otherMembers,
      visibleOtherMembers,
      allMembers,
      visibleLists,
      visibleTasks,
      pendingAssignedTasks,
      declinedAssignedTasks,
      visibleNotes,
      snapshot.tags,
      snapshot.calendarEvents,
      snapshot.dailyOverrides,
      pushToast,
      switchDemoUser,
      addDemoMember,
      removeDemoMember,
      signInWithGoogle,
      signOutGoogle,
      deleteMyAccount,
      joinHouseholdByCode,
      resetDemoData,
      createTask,
      updateTask,
      deleteTask,
      toggleTaskComplete,
      clearCompletedToday,
      pushTaskToTomorrow,
      moveTaskToDate,
      toggleSubtask,
      setTaskActualBandwidth,
      acceptAssignedTask,
      declineAssignedTask,
      reclaimDeclinedTask,
      createNote,
      updateNote,
      deleteNote,
      toggleNoteChecklistItem,
      convertNoteToTask,
      createList,
      updateList,
      deleteList,
      createTag,
      deleteTag,
      importTickTickBackup,
      calendarConnected,
      calendarSyncing,
      effectiveLastCalendarSyncAt,
      connectGoogleCalendar,
      disconnectGoogleCalendar,
      syncGoogleCalendarNow,
      updateSelectedCalendars,
      updateTaskCalendarId,
      pushTaskToCalendar,
      toggleCalendarEventIncluded,
      updateCalendarEventComplexity,
      setDailyCapacityOverride,
      updateThemeSettings,
      updateDashboardSettings,
      updateBandwidthSettings,
      updateMorningBriefingSettings,
      updateCurrentUserProfile,
      enableNotifications,
    ]
  );

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
};

export const AppStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ToastProvider>
    <AppStoreInner>{children}</AppStoreInner>
  </ToastProvider>
);

export function useAppStore(): AppStoreContextValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppStoreProvider');
  return ctx;
}
