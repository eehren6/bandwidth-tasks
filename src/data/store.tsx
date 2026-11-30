import React, { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { isNativeAndroid, showAndroidNotification } from '../lib/androidBridge';
import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  getDoc,
  arrayUnion,
} from 'firebase/firestore';
import {
  BandwidthSettings,
  CalendarEventItem,
  ComplexityLevel,
  DailyCapacityOverride,
  DashboardSettings,
  Household,
  MAX_WORKSPACE_MEMBERS,
  Note,
  Tag,
  Task,
  TaskList,
  ThemeSettings,
  UserProfile,
} from '../types/models';
import { createSeedData, deriveInitials, HouseholdStateSnapshot } from './seedData';
import { applyMaterialYouTheme, DEFAULT_THEME_SETTINGS } from '../lib/theme';
import { DEFAULT_BANDWIDTH_SETTINGS } from '../lib/bandwidth';
import { getNextOccurrenceDate } from '../lib/recurrence';
import { getTodayString, getTomorrowString } from '../lib/dateUtils';
import { TickTickImportPreview } from '../lib/ticktickImport';
import {
  getFirebaseAuth,
  getFirebaseDb,
  getGoogleProvider,
  isFirebaseConfigured,
} from '../lib/firebase';
import { registerPushToken, showLocalBrowserNotification } from '../lib/notifications';

const STORAGE_KEY = 'bandwidth_workspace_state_v2';
const ACTIVE_USER_KEY = 'bandwidth_active_demo_uid_v2';

export interface ToastNotice {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface AppStoreContextValue {
  mode: 'demo' | 'firebase';
  firebaseReady: boolean;
  firebaseUser: FirebaseUser | null;
  authLoading: boolean;
  /** True once initial task data has loaded (immediately in demo mode, after first snapshot in live mode) */
  tasksHydrated: boolean;
  /** True when Firebase is configured, user isn't signed in yet, and hasn't chosen Preview Mode */
  needsLogin: boolean;
  enterPreviewMode: () => void;
  household: Household;
  currentUser: UserProfile;
  otherMembers: UserProfile[];
  /** Other members who have opted in to sharing their tasks */
  visibleOtherMembers: UserProfile[];
  allMembers: UserProfile[];
  /** Filtered to hide other members' private lists */
  visibleLists: TaskList[];
  /** Filtered by strict private boundary & opt-in group task visibility */
  visibleTasks: Task[];
  /** Incoming tasks assigned to currentUser awaiting Accept / Decline */
  pendingAssignedTasks: Task[];
  /** Tasks currentUser assigned to someone else that were declined and returned */
  declinedAssignedTasks: Task[];
  /** Filtered to hide other members' private notes */
  visibleNotes: Note[];
  tags: Tag[];
  calendarEvents: CalendarEventItem[];
  dailyOverrides: DailyCapacityOverride[];
  toasts: ToastNotice[];
  dismissToast: (id: string) => void;
  pushToast: (message: string, actionLabel?: string, onAction?: () => void) => void;

  // Workspace members (up to 5) & auth
  switchDemoUser: (uid: string) => void;
  addDemoMember: (displayName: string, email: string) => boolean;
  removeDemoMember: (uid: string) => void;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  joinHouseholdByCode: (code: string) => Promise<boolean>;
  resetDemoData: () => void;

  // Task CRUD & assignment actions
  createTask: (input: Partial<Task> & { title: string }) => Task;
  updateTask: (taskId: string, patch: Partial<Task>) => void;
  deleteTask: (taskId: string) => void;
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
  importTickTickBackup: (preview: TickTickImportPreview) => {
    listsCreated: number;
    tagsCreated: number;
    tasksImported: number;
    notesImported: number;
  };

  // Calendar events & Daily capacity overrides
  toggleCalendarEventIncluded: (eventId: string) => void;
  updateCalendarEventComplexity: (eventId: string, complexity: ComplexityLevel) => void;
  setDailyCapacityOverride: (dateStr: string, capacityPct: number | null, label?: string) => void;

  // Settings & Customizations
  updateThemeSettings: (patch: Partial<ThemeSettings>) => void;
  updateDashboardSettings: (patch: Partial<DashboardSettings>) => void;
  updateBandwidthSettings: (patch: Partial<BandwidthSettings>) => void;
  updateCurrentUserProfile: (patch: Partial<UserProfile>) => void;
  enableNotifications: () => Promise<boolean>;
}

const AppStoreContext = createContext<AppStoreContextValue | null>(null);

const MEMBER_COLORS = ['#1a73e8', '#006a6a', '#6750a4', '#b3472a', '#1e6e3e'];
const IMPORT_COLORS = ['#1a73e8', '#1e6e3e', '#b3472a', '#6750a4', '#006a6a', '#8d6000', '#9c3b65'];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Recursively strips `undefined` values because Cloud Firestore throws
 * "Unsupported field value: undefined" and aborts the write otherwise.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

function loadDemoSnapshot(): HouseholdStateSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HouseholdStateSnapshot;
      if (parsed && parsed.household && parsed.users && Array.isArray(parsed.tasks)) {
        return {
          ...parsed,
          notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        };
      }
    }
  } catch {
    // Fallback to fresh seed data
  }
  return createSeedData();
}

function createEmptyLiveSnapshot(): HouseholdStateSnapshot {
  return {
    household: {
      id: '',
      name: 'My Workspace',
      inviteCode: '',
      memberUids: [],
      memberEmails: [],
      createdAt: '',
    },
    users: {},
    lists: [],
    tags: [],
    tasks: [],
    notes: [],
    calendarEvents: [],
    dailyOverrides: [],
  };
}

export const AppStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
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
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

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

  const pushToast = useCallback((message: string, actionLabel?: string, onAction?: () => void) => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-2), { id, message, actionLabel, onAction }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (isLiveFirebase || isFirebaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors
    }
  }, [snapshot, isLiveFirebase]);

  // Listen to Firebase Auth state & handle redirect sign-in result when configured
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthLoading(false);
      return;
    }
    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthLoading(false);
      return;
    }
    const safetyTimer = window.setTimeout(() => {
      setAuthLoading(false);
    }, 3500);

    getRedirectResult(auth).catch((err) => {
      console.warn('Redirect sign-in check:', err);
    });

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      window.clearTimeout(safetyTimer);
      setFirebaseUser(user);
      setAuthLoading(false);

      if (!user) {
        if (!previewOverrideRef.current) {
          setSnapshot(createEmptyLiveSnapshot());
          setTasksHydrated(false);
        }
        return;
      }

      setPreviewOverride(false);
      setTasksHydrated(false);
      setSnapshot(createEmptyLiveSnapshot());

      try {
        const db = getFirebaseDb();
        if (db) {
          const userRef = doc(db, 'users', user.uid);
          const userSnap = await getDoc(userRef);
          if (!userSnap.exists()) {
            const hhId = `ws-${user.uid.slice(0, 8)}`;
            const inviteCode = `BW-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
            const displayName = user.displayName || user.email?.split('@')[0] || 'User';
            const newProfile: UserProfile = {
              uid: user.uid,
              displayName,
              email: user.email || '',
              initials: deriveInitials(displayName),
              avatarColor: '#1a73e8',
              ...(user.photoURL ? { photoURL: user.photoURL } : {}),
              householdId: hhId,
              shareTasksWithGroup: false,
              theme: { ...DEFAULT_THEME_SETTINGS },
              dashboard: {
                showCalendarEvents: true,
                showOverdueTray: true,
                showCompletedToday: true,
                showQuickAdd: true,
              },
              bandwidth: { ...DEFAULT_BANDWIDTH_SETTINGS },
              notificationsEnabled: false,
              calendarSyncEnabled: false,
              gmailSyncEnabled: false,
            };
            await setDoc(doc(db, 'households', hhId), {
              id: hhId,
              name: `${displayName}'s Workspace`,
              inviteCode,
              memberUids: [user.uid],
              memberEmails: user.email ? [user.email] : [],
              createdAt: new Date().toISOString(),
            });
            await setDoc(doc(db, 'invites', inviteCode), {
              code: inviteCode,
              householdId: hhId,
              name: `${displayName}'s Workspace`,
            });
            await setDoc(userRef, stripUndefined(newProfile));
            await setDoc(doc(db, 'lists', `list-${hhId}-main`), {
              id: `list-${hhId}-main`,
              householdId: hhId,
              name: 'General',
              description: 'Shared workspace tasks',
              icon: 'home',
              color: '#1a73e8',
              isPrivate: false,
              ownerId: user.uid,
              defaultSort: 'bandwidth_desc',
              defaultGroup: 'none',
              order: 0,
            });
          }
        }
      } catch (err) {
        console.error('Error initializing user workspace:', err);
        pushToast('Could not finish loading profile from Firestore — check connection/rules');
      }
    });

    return () => {
      window.clearTimeout(safetyTimer);
      unsubAuth();
    };
  }, []);

  // Subscribe to real-time Firestore collections using static-rule-provable queries
  useEffect(() => {
    if (!isLiveFirebase || !firebaseUser) return;
    const db = getFirebaseDb();
    if (!db) return;

    let subscribedHouseholdId: string | null = null;
    let backfilledInviteCode: string | null = null;
    const householdCleanups: Array<() => void> = [];
    const runHouseholdCleanups = () => {
      while (householdCleanups.length) {
        householdCleanups.pop()?.();
      }
    };

    // Personal calendar events & capacity overrides depend only on uid — attach once
    const unsubCal = onSnapshot(
      query(collection(db, 'calendarEvents'), where('uid', '==', firebaseUser.uid)),
      (qs) => {
        setSnapshot((prev) => ({
          ...prev,
          calendarEvents: qs.docs.map((d) => d.data() as CalendarEventItem),
        }));
      }
    );
    const unsubOverrides = onSnapshot(
      query(collection(db, 'dailyOverrides'), where('uid', '==', firebaseUser.uid)),
      (qs) => {
        setSnapshot((prev) => ({
          ...prev,
          dailyOverrides: qs.docs.map((d) => d.data() as DailyCapacityOverride),
        }));
      }
    );

    const unsubMe = onSnapshot(doc(db, 'users', firebaseUser.uid), (meSnap) => {
      if (!meSnap.exists()) return;
      const me = meSnap.data() as UserProfile;
      const hhId = me.householdId;

      // Always keep currentUser's profile fresh without tearing down household listeners
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [me.uid]: me },
      }));

      if (!hhId || hhId === subscribedHouseholdId) {
        return;
      }
      subscribedHouseholdId = hhId;
      runHouseholdCleanups();

      // Household + automatic /invites/{code} backfill for existing workspaces
      householdCleanups.push(
        onSnapshot(doc(db, 'households', hhId), (hhSnap) => {
          if (hhSnap.exists()) {
            const hhData = hhSnap.data() as Household;
            setSnapshot((prev) => ({ ...prev, household: hhData }));
            if (hhData.inviteCode && hhData.inviteCode !== backfilledInviteCode) {
              backfilledInviteCode = hhData.inviteCode;
              setDoc(
                doc(db, 'invites', hhData.inviteCode),
                { code: hhData.inviteCode, householdId: hhData.id, name: hhData.name },
                { merge: true }
              ).catch(() => {
                // Ignore if offline
              });
            }
          }
        })
      );

      // Workspace members
      householdCleanups.push(
        onSnapshot(query(collection(db, 'users'), where('householdId', '==', hhId)), (qs) => {
          const usersMap: Record<string, UserProfile> = {};
          qs.forEach((d) => {
            usersMap[d.id] = d.data() as UserProfile;
          });
          setSnapshot((prev) => ({ ...prev, users: usersMap }));
        })
      );

      // Lists: merge shared (isPrivate == false) + owned (ownerId == uid)
      const sharedLists = new Map<string, TaskList>();
      const ownedLists = new Map<string, TaskList>();
      const emitLists = () => {
        const merged = new Map<string, TaskList>([...sharedLists, ...ownedLists]);
        const sorted = Array.from(merged.values()).sort((a, b) => a.order - b.order);
        setSnapshot((prev) => ({ ...prev, lists: sorted }));
      };
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'lists'), where('householdId', '==', hhId), where('isPrivate', '==', false)),
          (qs) => {
            sharedLists.clear();
            qs.docs.forEach((d) => sharedLists.set(d.id, d.data() as TaskList));
            emitLists();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'lists'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedLists.clear();
            qs.docs.forEach((d) => ownedLists.set(d.id, d.data() as TaskList));
            emitLists();
          }
        )
      );

      // Tags
      householdCleanups.push(
        onSnapshot(query(collection(db, 'tags'), where('householdId', '==', hhId)), (qs) => {
          setSnapshot((prev) => ({ ...prev, tags: qs.docs.map((d) => d.data() as Tag) }));
        })
      );

      // Tasks: merge shared + owned + assigned so Firestore rules statically verify every query
      const sharedTasks = new Map<string, Task>();
      const ownedTasks = new Map<string, Task>();
      const assignedTasks = new Map<string, Task>();
      let sharedReady = false;
      let ownedReady = false;
      let assignedReady = false;
      const emitTasks = () => {
        const merged = new Map<string, Task>([...sharedTasks, ...ownedTasks, ...assignedTasks]);
        setSnapshot((prev) => ({ ...prev, tasks: Array.from(merged.values()) }));
        if (sharedReady && ownedReady && assignedReady) {
          setTasksHydrated(true);
        }
      };
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tasks'), where('householdId', '==', hhId), where('isPrivate', '==', false)),
          (qs) => {
            sharedTasks.clear();
            qs.docs.forEach((d) => sharedTasks.set(d.id, d.data() as Task));
            sharedReady = true;
            emitTasks();
          },
          (err) => {
            console.error('Shared tasks listener error:', err);
            sharedReady = true;
            emitTasks();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tasks'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedTasks.clear();
            qs.docs.forEach((d) => ownedTasks.set(d.id, d.data() as Task));
            ownedReady = true;
            emitTasks();
          },
          (err) => {
            console.error('Owned tasks listener error:', err);
            ownedReady = true;
            emitTasks();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tasks'), where('assigneeId', '==', firebaseUser.uid)),
          (qs) => {
            assignedTasks.clear();
            qs.docs.forEach((d) => assignedTasks.set(d.id, d.data() as Task));
            assignedReady = true;
            emitTasks();
          },
          (err) => {
            console.error('Assigned tasks listener error:', err);
            assignedReady = true;
            emitTasks();
          }
        )
      );

      // Notes: merge shared + owned
      const sharedNotes = new Map<string, Note>();
      const ownedNotes = new Map<string, Note>();
      const emitNotes = () => {
        const merged = new Map<string, Note>([...sharedNotes, ...ownedNotes]);
        setSnapshot((prev) => ({ ...prev, notes: Array.from(merged.values()) }));
      };
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'notes'), where('householdId', '==', hhId), where('isPrivate', '==', false)),
          (qs) => {
            sharedNotes.clear();
            qs.docs.forEach((d) => sharedNotes.set(d.id, d.data() as Note));
            emitNotes();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'notes'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedNotes.clear();
            qs.docs.forEach((d) => ownedNotes.set(d.id, d.data() as Note));
            emitNotes();
          }
        )
      );
    });

    return () => {
      unsubMe();
      unsubCal();
      unsubOverrides();
      runHouseholdCleanups();
    };
  }, [isLiveFirebase, firebaseUser]);

  const activeUid = isLiveFirebase && firebaseUser ? firebaseUser.uid : demoUid;
  const allMembers = useMemo(() => Object.values(snapshot.users), [snapshot.users]);
  const currentUser = useMemo<UserProfile>(() => {
    if (isLiveFirebase && firebaseUser && !snapshot.users[activeUid]) {
      const name = firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Me';
      return {
        uid: firebaseUser.uid,
        displayName: name,
        email: firebaseUser.email || '',
        initials: deriveInitials(name),
        avatarColor: '#1a73e8',
        photoURL: firebaseUser.photoURL || undefined,
        householdId: snapshot.household.id,
        shareTasksWithGroup: false,
        theme: DEFAULT_THEME_SETTINGS,
        dashboard: {
          showCalendarEvents: true,
          showOverdueTray: true,
          showCompletedToday: true,
          showQuickAdd: true,
        },
        bandwidth: DEFAULT_BANDWIDTH_SETTINGS,
        notificationsEnabled: false,
        calendarSyncEnabled: false,
        gmailSyncEnabled: false,
      };
    }
    return (
      snapshot.users[activeUid] ||
      allMembers[0] || {
        uid: activeUid,
        displayName: 'Alex',
        email: 'alex@gmail.com',
        initials: 'A',
        avatarColor: '#1a73e8',
        householdId: snapshot.household.id,
        shareTasksWithGroup: true,
        theme: DEFAULT_THEME_SETTINGS,
        dashboard: {
          showCalendarEvents: true,
          showOverdueTray: true,
          showCompletedToday: true,
          showQuickAdd: true,
        },
        bandwidth: DEFAULT_BANDWIDTH_SETTINGS,
        notificationsEnabled: false,
        calendarSyncEnabled: false,
        gmailSyncEnabled: false,
      }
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
    return snapshot.lists
      .filter((l) => !l.isPrivate || l.ownerId === currentUser.uid)
      .sort((a, b) => a.order - b.order);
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

  // Reset live notification tracking whenever the active user changes or tasks un-hydrate
  const lastNotifUidRef = useRef<string>(currentUser.uid);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const hasInitializedRef = useRef<boolean>(false);
  const notifiedWatchedDoneRef = useRef<Set<string>>(new Set());
  const watchedInitializedRef = useRef<boolean>(false);
  const prevAssignStatusRef = useRef<Map<string, string | undefined>>(new Map());
  const assignRespInitRef = useRef<boolean>(false);

  if (lastNotifUidRef.current !== currentUser.uid || !tasksHydrated) {
    if (lastNotifUidRef.current !== currentUser.uid) {
      lastNotifUidRef.current = currentUser.uid;
    }
    notifiedIdsRef.current.clear();
    hasInitializedRef.current = false;
    notifiedWatchedDoneRef.current.clear();
    watchedInitializedRef.current = false;
    prevAssignStatusRef.current.clear();
    assignRespInitRef.current = false;
  }

  // Notify user automatically when a new task is assigned to them
  useEffect(() => {
    if (!tasksHydrated) return;
    if (!hasInitializedRef.current) {
      pendingAssignedTasks.forEach((t) => notifiedIdsRef.current.add(t.id));
      hasInitializedRef.current = true;
      return;
    }
    for (const task of pendingAssignedTasks) {
      if (!notifiedIdsRef.current.has(task.id)) {
        notifiedIdsRef.current.add(task.id);
        const sender = snapshot.users[task.assignedByUid || task.ownerId];
        const senderName = sender?.displayName || 'A teammate';
        pushToast(`${senderName} assigned you: "${task.title}"`);
        showLocalBrowserNotification(
          `New Task from ${senderName}`,
          `${task.title} — Open Bandwidth to accept or decline.`
        );
        showAndroidNotification(
          `New Task from ${senderName}`,
          `${task.title} — Tap to accept or decline.`
        );
      }
    }
  }, [tasksHydrated, pendingAssignedTasks, snapshot.users, pushToast]);

  // Notify watchers automatically when a watched task is completed by its assignee
  useEffect(() => {
    if (!tasksHydrated) return;
    const completedWatched = visibleTasks.filter(
      (t) =>
        t.status === 'done' &&
        t.assigneeId !== currentUser.uid &&
        Array.isArray(t.watcherUids) &&
        t.watcherUids.includes(currentUser.uid)
    );
    if (!watchedInitializedRef.current) {
      completedWatched.forEach((t) => notifiedWatchedDoneRef.current.add(t.id));
      watchedInitializedRef.current = true;
      return;
    }
    for (const task of completedWatched) {
      if (!notifiedWatchedDoneRef.current.has(task.id)) {
        notifiedWatchedDoneRef.current.add(task.id);
        const completer = snapshot.users[task.assigneeId];
        const completerName = completer?.displayName || 'A teammate';
        pushToast(`${completerName} completed "${task.title}"`);
        showLocalBrowserNotification(
          `Task Completed by ${completerName}`,
          `"${task.title}" is now done.`
        );
        showAndroidNotification(
          `Task Completed by ${completerName}`,
          `"${task.title}" is now done.`
        );
      }
    }
  }, [tasksHydrated, visibleTasks, currentUser.uid, snapshot.users, pushToast]);

  // Notify the assigner automatically when a teammate accepts or declines their assigned task
  useEffect(() => {
    if (!tasksHydrated) return;
    const outgoing = visibleTasks.filter((t) => t.assignedByUid === currentUser.uid);
    if (!assignRespInitRef.current) {
      outgoing.forEach((t) => prevAssignStatusRef.current.set(t.id, t.assignmentStatus));
      assignRespInitRef.current = true;
      return;
    }

    for (const task of outgoing) {
      const prevStatus = prevAssignStatusRef.current.get(task.id);
      const currStatus = task.assignmentStatus;
      if (prevStatus === 'pending' && currStatus === 'accepted' && task.assigneeId !== currentUser.uid) {
        const assignee = snapshot.users[task.assigneeId];
        const assigneeName = assignee?.displayName || 'Your teammate';
        const watching = Array.isArray(task.watcherUids) && task.watcherUids.includes(currentUser.uid);
        const body = watching
          ? `${assigneeName} accepted "${task.title}" (you'll be notified when done)`
          : `${assigneeName} accepted "${task.title}"`;
        pushToast(body);
        showLocalBrowserNotification(`Task Accepted by ${assigneeName}`, body);
        showAndroidNotification(`Task Accepted by ${assigneeName}`, body);
      } else if (prevStatus === 'pending' && currStatus === 'declined') {
        const decliner = snapshot.users[task.declinedByUid || ''];
        const declinerName = decliner?.displayName || 'Your teammate';
        const reason = task.declineReason ? ` — ${task.declineReason}` : '';
        const body = `${declinerName} declined "${task.title}"${reason}`;
        pushToast(body);
        showLocalBrowserNotification(`Task Declined by ${declinerName}`, body);
        showAndroidNotification(`Task Declined by ${declinerName}`, body);
      }
      prevAssignStatusRef.current.set(task.id, currStatus);
    }
  }, [tasksHydrated, visibleTasks, currentUser.uid, snapshot.users, pushToast]);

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
      const target = snapshot.users[uid];
      if (target) {
        pushToast(`Switched preview account to ${target.displayName}`);
      }
    },
    [snapshot.users, pushToast]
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
      const newMember: UserProfile = {
        uid,
        displayName: trimmedName,
        email: trimmedEmail || `${trimmedName.toLowerCase().replace(/\s+/g, '')}@gmail.com`,
        initials: deriveInitials(trimmedName),
        avatarColor: color,
        householdId: activeHouseholdId,
        shareTasksWithGroup: true,
        theme: { ...DEFAULT_THEME_SETTINGS, seedColor: color },
        dashboard: {
          showCalendarEvents: true,
          showOverdueTray: true,
          showCompletedToday: true,
          showQuickAdd: true,
        },
        bandwidth: { ...DEFAULT_BANDWIDTH_SETTINGS },
        notificationsEnabled: false,
        calendarSyncEnabled: false,
        gmailSyncEnabled: false,
      };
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
      const target = snapshot.users[uid];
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
    [currentUser.uid, snapshot.users, pushToast]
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
    if (isNativeAndroid()) {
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

  const joinHouseholdByCode = useCallback(
    async (code: string): Promise<boolean> => {
      const trimmed = code.trim().toUpperCase();
      if (!trimmed) return false;
      if (!isLiveFirebase || !firebaseUser) {
        pushToast(`Preview mode is active — add up to ${MAX_WORKSPACE_MEMBERS} members below!`);
        return true;
      }
      const db = getFirebaseDb();
      if (!db) return false;
      try {
        const inviteSnap = await getDoc(doc(db, 'invites', trimmed));
        if (!inviteSnap.exists()) {
          pushToast(`No workspace found with invite code "${trimmed}"`);
          return false;
        }
        const inviteData = inviteSnap.data() as {
          householdId: string;
          name?: string;
        };
        const targetHhId = inviteData.householdId;
        if (!targetHhId) {
          pushToast(`Invalid invite code "${trimmed}"`);
          return false;
        }

        if (currentUser.householdId !== targetHhId) {
          try {
            await updateDoc(doc(db, 'households', targetHhId), {
              memberUids: arrayUnion(firebaseUser.uid),
              ...(firebaseUser.email ? { memberEmails: arrayUnion(firebaseUser.email) } : {}),
            });
          } catch {
            pushToast(`Workspace is full (maximum ${MAX_WORKSPACE_MEMBERS} members) or unavailable`);
            return false;
          }
        }

        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          householdId: targetHhId,
        });
        pushToast(`Joined "${inviteData.name || 'workspace'}"!`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not join workspace with that code';
        pushToast(msg);
        return false;
      }
    },
    [isLiveFirebase, firebaseUser, currentUser.householdId, pushToast]
  );

  const resetDemoData = useCallback(() => {
    const fresh = createSeedData();
    setSnapshot(fresh);
    setDemoUid('user-alex');
    pushToast('Reset workspace to fresh sample data');
  }, [pushToast]);

  // Task actions
  const createTask = useCallback(
    (input: Partial<Task> & { title: string }): Task => {
      const now = new Date().toISOString();
      const targetListId = input.listId || visibleLists[0]?.id || 'list-household';
      const targetList = snapshot.lists.find((l) => l.id === targetListId);
      const requestedAssignee = input.assigneeId || currentUser.uid;
      const isAssignedToOther = requestedAssignee !== currentUser.uid;

      // Never force a task private if it's explicitly being assigned to another member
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
        scheduledDate: input.scheduledDate === undefined ? getTodayString() : input.scheduledDate,
        scheduledTime: input.scheduledTime ?? null,
        durationMinutes: input.durationMinutes ?? null,
        complexity: input.complexity ?? null,
        bandwidthOverridePct: input.bandwidthOverridePct ?? null,
        actualBandwidthPct: null,
        recurrence: input.recurrence ?? null,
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
        const assignee = snapshot.users[task.assigneeId];
        pushToast(`Sent task to ${assignee?.displayName || 'member'} (awaiting acceptance)`);
      }

      return task;
    },
    [visibleLists, snapshot.lists, activeHouseholdId, snapshot.users, currentUser.uid, syncDoc, pushToast]
  );

  const updateTask = useCallback(
    (taskId: string, patch: Partial<Task>) => {
      const now = new Date().toISOString();
      const existing = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!existing) return;

      const nextAssignee = patch.assigneeId ?? existing.assigneeId;
      const isDeclineAction = patch.assignmentStatus === 'declined';
      const reassignedToOther =
        !isDeclineAction &&
        patch.assigneeId !== undefined &&
        patch.assigneeId !== existing.assigneeId &&
        patch.assigneeId !== currentUser.uid;

      const assignmentPatch: Partial<Task> = reassignedToOther
        ? {
            isPrivate: false,
            assignmentStatus: 'pending',
            assignedByUid: currentUser.uid,
            declinedByUid: null,
            declineReason: null,
          }
        : patch.assignmentStatus === undefined &&
          nextAssignee === currentUser.uid &&
          patch.assigneeId === currentUser.uid &&
          existing.assignmentStatus === 'declined'
        ? { assignmentStatus: 'accepted', declineReason: null, declinedByUid: null }
        : {};

      const updated: Task = { ...existing, ...patch, ...assignmentPatch, updatedAt: now };

      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? updated : t)),
      }));

      syncDoc('tasks', taskId, updated);
      if (reassignedToOther) {
        const target = snapshotRef.current.users[nextAssignee];
        pushToast(`Assigned "${updated.title}" to ${target?.displayName || 'member'}`);
      }
    },
    [currentUser.uid, syncDoc, pushToast]
  );

  const acceptAssignedTask = useCallback(
    (taskId: string, keepAssignerAsWatcher = false) => {
      const target = snapshot.tasks.find((t) => t.id === taskId);
      const senderUid = target?.assignedByUid || target?.ownerId;
      const existingWatchers = target?.watcherUids || [];
      const nextWatchers =
        keepAssignerAsWatcher && senderUid && senderUid !== currentUser.uid
          ? Array.from(new Set([...existingWatchers, senderUid]))
          : existingWatchers;

      updateTask(taskId, {
        assignmentStatus: 'accepted',
        declineReason: null,
        watcherUids: nextWatchers,
      });

      if (keepAssignerAsWatcher && senderUid && senderUid !== currentUser.uid) {
        const sender = snapshot.users[senderUid];
        pushToast(`Task accepted — ${sender?.displayName || 'assigner'} will be notified when done`);
      } else {
        pushToast('Task accepted and added to your schedule');
      }
    },
    [snapshot.tasks, snapshot.users, currentUser.uid, updateTask, pushToast]
  );

  const declineAssignedTask = useCallback(
    (taskId: string, reason?: string) => {
      const target = snapshot.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const returnToUid = target.assignedByUid || target.ownerId;
      const sender = snapshot.users[returnToUid];
      const prevAssigneeId = target.assigneeId;
      const prevAssignedByUid = target.assignedByUid;

      updateTask(taskId, {
        assignmentStatus: 'declined',
        assigneeId: returnToUid,
        declinedByUid: currentUser.uid,
        declineReason: reason?.trim() || `Declined by ${currentUser.displayName}`,
      });

      pushToast(
        `Declined "${target.title}" — returned to ${sender?.displayName || 'sender'}`,
        'Undo',
        () => {
          updateTask(taskId, {
            assignmentStatus: 'pending',
            assigneeId: prevAssigneeId,
            assignedByUid: prevAssignedByUid ?? returnToUid,
            declinedByUid: null,
            declineReason: null,
          });
        }
      );
    },
    [snapshot.tasks, snapshot.users, currentUser.uid, currentUser.displayName, updateTask, pushToast]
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
      updatedTasks.forEach((u) => syncDoc('tasks', u.id, u));

      pushToast(
        `Cleared ${taskIds.length} completed ${taskIds.length === 1 ? 'task' : 'tasks'} from Today`,
        'Undo',
        () => {
          const restoreAt = new Date().toISOString();
          const restoredTasks: Task[] = [];
          for (const t of snapshotRef.current.tasks) {
            if (idSet.has(t.id)) {
              restoredTasks.push({ ...t, clearedFromTodayAt: null, updatedAt: restoreAt });
            }
          }
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) =>
              idSet.has(t.id) ? { ...t, clearedFromTodayAt: null, updatedAt: restoreAt } : t
            ),
          }));
          restoredTasks.forEach((r) => syncDoc('tasks', r.id, r));
        }
      );
    },
    [syncDoc, pushToast]
  );

  const deleteTask = useCallback(
    (taskId: string) => {
      const existing = snapshot.tasks.find((t) => t.id === taskId);
      setSnapshot((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== taskId) }));
      removeDoc('tasks', taskId);
      if (existing) {
        pushToast(`Deleted "${existing.title}"`, 'Undo', () => {
          setSnapshot((prev) => ({ ...prev, tasks: [existing, ...prev.tasks] }));
          syncDoc('tasks', existing.id, existing);
        });
      }
    },
    [snapshot.tasks, removeDoc, pushToast, syncDoc]
  );

  const toggleTaskComplete = useCallback(
    (taskId: string) => {
      const target = snapshot.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const todayStr = getTodayString();

      if (target.status === 'todo') {
        const completedTask: Task = {
          ...target,
          status: 'done',
          assignmentStatus: 'accepted',
          completedAt: nowIso,
          updatedAt: nowIso,
        };

        let nextRecurringTask: Task | null = null;
        if (target.recurrence) {
          const nextDate = getNextOccurrenceDate(target.scheduledDate, todayStr, target.recurrence);
          if (nextDate) {
            nextRecurringTask = {
              ...target,
              id: makeId('task'),
              status: 'todo',
              assignmentStatus: 'accepted',
              scheduledDate: nextDate,
              subtasks: target.subtasks.map((st) => ({ ...st, done: false })),
              actualBandwidthPct: null,
              completedAt: null,
              googleCalendarEventId: null,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
          }
        }

        setSnapshot((prev) => ({
          ...prev,
          tasks: [
            ...(nextRecurringTask ? [nextRecurringTask] : []),
            ...prev.tasks.map((t) => (t.id === taskId ? completedTask : t)),
          ],
        }));
        syncDoc('tasks', completedTask.id, completedTask);
        if (nextRecurringTask) {
          syncDoc('tasks', nextRecurringTask.id, nextRecurringTask);
          pushToast(`Completed! Next occurrence scheduled for ${nextRecurringTask.scheduledDate}`);
        } else {
          pushToast(`Completed "${target.title}"`, 'Undo', () => {
            updateTask(taskId, { status: 'todo', completedAt: null, actualBandwidthPct: null });
          });
        }
      } else {
        updateTask(taskId, {
          status: 'todo',
          completedAt: null,
          clearedFromTodayAt: null,
          actualBandwidthPct: null,
        });
      }
    },
    [snapshot.tasks, syncDoc, pushToast, updateTask]
  );

  const pushTaskToTomorrow = useCallback(
    (taskId: string) => {
      const target = snapshot.tasks.find((t) => t.id === taskId);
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
    [snapshot.tasks, updateTask, pushToast]
  );

  const moveTaskToDate = useCallback(
    (taskId: string, dateStr: string) => {
      updateTask(taskId, { scheduledDate: dateStr });
    },
    [updateTask]
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const target = snapshot.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const subtasks = target.subtasks.map((st) =>
        st.id === subtaskId ? { ...st, done: !st.done } : st
      );
      updateTask(taskId, { subtasks });
    },
    [snapshot.tasks, updateTask]
  );

  const setTaskActualBandwidth = useCallback(
    (taskId: string, actualPct: number | null) => {
      updateTask(taskId, { actualBandwidthPct: actualPct });
    },
    [updateTask]
  );

  // Notes CRUD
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
      syncDoc('notes', noteId, updated);
    },
    [syncDoc]
  );

  const deleteNote = useCallback(
    (noteId: string) => {
      const existing = snapshot.notes.find((n) => n.id === noteId);
      setSnapshot((prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }));
      removeDoc('notes', noteId);
      if (existing) {
        pushToast(`Deleted note "${existing.title}"`, 'Undo', () => {
          setSnapshot((prev) => ({ ...prev, notes: [existing, ...prev.notes] }));
          syncDoc('notes', existing.id, existing);
        });
      }
    },
    [snapshot.notes, removeDoc, pushToast, syncDoc]
  );

  const toggleNoteChecklistItem = useCallback(
    (noteId: string, itemId: string) => {
      const target = snapshot.notes.find((n) => n.id === noteId);
      if (!target) return;
      const checklist = target.checklist.map((item) =>
        item.id === itemId ? { ...item, done: !item.done } : item
      );
      updateNote(noteId, { checklist });
    },
    [snapshot.notes, updateNote]
  );

  const convertNoteToTask = useCallback(
    (noteId: string): Task | null => {
      const note = snapshot.notes.find((n) => n.id === noteId);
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
    [snapshot.notes, createTask, pushToast]
  );

  // Lists & Tags
  const createList = useCallback(
    (input: Omit<TaskList, 'id' | 'householdId' | 'ownerId' | 'order'>): TaskList => {
      const list: TaskList = {
        ...input,
        id: makeId('list'),
        householdId: activeHouseholdId,
        ownerId: currentUser.uid,
        order: snapshot.lists.length,
      };
      setSnapshot((prev) => ({ ...prev, lists: [...prev.lists, list] }));
      syncDoc('lists', list.id, list);
      return list;
    },
    [activeHouseholdId, snapshot.lists.length, currentUser.uid, syncDoc]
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
      syncDoc('lists', listId, updated);
    },
    [syncDoc]
  );

  const deleteList = useCallback(
    (listId: string) => {
      const fallbackId = visibleLists.find((l) => l.id !== listId)?.id || '';
      const now = new Date().toISOString();
      const affectedTasks = snapshotRef.current.tasks
        .filter((t) => t.listId === listId)
        .map((t) => ({ ...t, listId: fallbackId, updatedAt: now }));
      setSnapshot((prev) => ({
        ...prev,
        lists: prev.lists.filter((l) => l.id !== listId),
        tasks: prev.tasks.map((t) =>
          t.listId === listId ? { ...t, listId: fallbackId, updatedAt: now } : t
        ),
      }));
      affectedTasks.forEach((t) => syncDoc('tasks', t.id, t));
      removeDoc('lists', listId);
    },
    [visibleLists, syncDoc, removeDoc]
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
      const affectedTasks = snapshotRef.current.tasks
        .filter((t) => t.tagIds.includes(tagId))
        .map((t) => ({ ...t, tagIds: t.tagIds.filter((id) => id !== tagId), updatedAt: now }));
      const affectedNotes = snapshotRef.current.notes
        .filter((n) => n.tagIds.includes(tagId))
        .map((n) => ({ ...n, tagIds: n.tagIds.filter((id) => id !== tagId), updatedAt: now }));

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
      affectedTasks.forEach((t) => syncDoc('tasks', t.id, t));
      affectedNotes.forEach((n) => syncDoc('notes', n.id, n));
      removeDoc('tags', tagId);
    },
    [syncDoc, removeDoc]
  );

  // TickTick Batch Import
  const importTickTickBackup = useCallback(
    (preview: TickTickImportPreview) => {
      const now = new Date().toISOString();
      const existingListsByName = new Map<string, TaskList>();
      snapshot.lists.forEach((l) => existingListsByName.set(l.name.toLowerCase(), l));

      const existingTagsByName = new Map<string, Tag>();
      snapshot.tags.forEach((t) => existingTagsByName.set(t.name.toLowerCase(), t));

      const newLists: TaskList[] = [];
      let nextOrder = snapshot.lists.length;
      for (const name of preview.listNames) {
        const key = name.toLowerCase();
        if (!existingListsByName.has(key)) {
          const list: TaskList = {
            id: makeId('list'),
            householdId: activeHouseholdId,
            name,
            description: 'Imported from TickTick',
            icon: 'checklist',
            color: IMPORT_COLORS[nextOrder % IMPORT_COLORS.length],
            isPrivate: false,
            ownerId: currentUser.uid,
            defaultSort: 'bandwidth_desc',
            defaultGroup: 'none',
            order: nextOrder++,
          };
          newLists.push(list);
          existingListsByName.set(key, list);
          syncDoc('lists', list.id, list);
        }
      }

      const newTags: Tag[] = [];
      let tagColorIdx = snapshot.tags.length;
      for (const name of preview.tagNames) {
        const key = name.toLowerCase();
        if (!existingTagsByName.has(key)) {
          const tag: Tag = {
            id: makeId('tag'),
            householdId: activeHouseholdId,
            name,
            color: IMPORT_COLORS[tagColorIdx++ % IMPORT_COLORS.length],
          };
          newTags.push(tag);
          existingTagsByName.set(key, tag);
          syncDoc('tags', tag.id, tag);
        }
      }

      const newTasks: Task[] = preview.tasks.map((pt) => {
        const list = existingListsByName.get(pt.listName.toLowerCase());
        const mappedTagIds = pt.tags
          .map((tn) => existingTagsByName.get(tn.toLowerCase())?.id)
          .filter((id): id is string => Boolean(id));
        const task: Task = {
          id: makeId('task'),
          householdId: activeHouseholdId,
          listId: list?.id || visibleLists[0]?.id || 'list-household',
          isPrivate: false,
          ownerId: currentUser.uid,
          assigneeId: currentUser.uid,
          assignmentStatus: 'accepted',
          assignedByUid: null,
          declineReason: null,
          title: pt.title,
          notes: pt.notes,
          tagIds: mappedTagIds,
          subtasks: pt.subtasks,
          status: pt.status,
          scheduledDate: pt.scheduledDate,
          scheduledTime: pt.scheduledTime,
          durationMinutes: null,
          complexity: pt.complexity,
          bandwidthOverridePct: null,
          actualBandwidthPct: null,
          recurrence: pt.recurrence,
          reminders: [],
          googleCalendarEventId: null,
          gmailSource: null,
          completedAt: pt.completedAt,
          createdAt: pt.createdAt || now,
          updatedAt: now,
        };
        syncDoc('tasks', task.id, task);
        return task;
      });

      const newNotes: Note[] = preview.notes.map((pn) => {
        const mappedTagIds = pn.tags
          .map((tn) => existingTagsByName.get(tn.toLowerCase())?.id)
          .filter((id): id is string => Boolean(id));
        const note: Note = {
          id: makeId('note'),
          householdId: activeHouseholdId,
          ownerId: currentUser.uid,
          isPrivate: false,
          pinned: false,
          title: pn.title,
          content: pn.content,
          color: null,
          tagIds: mappedTagIds,
          checklist: pn.checklist,
          attachments: [],
          customFields: [],
          createdAt: now,
          updatedAt: now,
        };
        syncDoc('notes', note.id, note);
        return note;
      });

      setSnapshot((prev) => ({
        ...prev,
        lists: [...prev.lists, ...newLists],
        tags: [...prev.tags, ...newTags],
        tasks: [...newTasks, ...prev.tasks],
        notes: [...newNotes, ...prev.notes],
      }));

      pushToast(
        `Imported ${newTasks.length} tasks, ${newNotes.length} notes, and ${newLists.length} new lists from TickTick!`
      );

      return {
        listsCreated: newLists.length,
        tagsCreated: newTags.length,
        tasksImported: newTasks.length,
        notesImported: newNotes.length,
      };
    },
    [snapshot.lists, snapshot.tags, activeHouseholdId, currentUser.uid, visibleLists, syncDoc, pushToast]
  );

  // Calendar events & Daily capacity overrides
  const toggleCalendarEventIncluded = useCallback(
    (eventId: string) => {
      const existing = snapshotRef.current.calendarEvents.find((ev) => ev.id === eventId);
      if (!existing) return;
      const updated = { ...existing, excludeFromBandwidth: !existing.excludeFromBandwidth };
      setSnapshot((prev) => ({
        ...prev,
        calendarEvents: prev.calendarEvents.map((ev) => (ev.id === eventId ? updated : ev)),
      }));
      syncDoc('calendarEvents', eventId, updated);
    },
    [syncDoc]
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
      syncDoc('calendarEvents', eventId, updated);
    },
    [syncDoc]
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
    (patch: Partial<UserProfile>) => {
      const existing = snapshotRef.current.users[currentUser.uid] || currentUser;
      const nextName = patch.displayName ?? existing.displayName;
      const updated: UserProfile = {
        ...existing,
        ...patch,
        initials: patch.displayName ? deriveInitials(nextName) : patch.initials ?? existing.initials,
      };
      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [currentUser.uid]: updated },
      }));
      syncDoc('users', currentUser.uid, updated);
    },
    [currentUser, syncDoc]
  );

  const updateThemeSettings = useCallback(
    (patch: Partial<ThemeSettings>) => {
      updateCurrentUserProfile({ theme: { ...currentUser.theme, ...patch } });
    },
    [currentUser.theme, updateCurrentUserProfile]
  );

  const updateDashboardSettings = useCallback(
    (patch: Partial<DashboardSettings>) => {
      updateCurrentUserProfile({ dashboard: { ...currentUser.dashboard, ...patch } });
    },
    [currentUser.dashboard, updateCurrentUserProfile]
  );

  const updateBandwidthSettings = useCallback(
    (patch: Partial<BandwidthSettings>) => {
      updateCurrentUserProfile({ bandwidth: { ...currentUser.bandwidth, ...patch } });
    },
    [currentUser.bandwidth, updateCurrentUserProfile]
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

  const value: AppStoreContextValue = {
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
    toasts,
    dismissToast,
    pushToast,
    switchDemoUser,
    addDemoMember,
    removeDemoMember,
    signInWithGoogle,
    signOutGoogle,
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
    toggleCalendarEventIncluded,
    updateCalendarEventComplexity,
    setDailyCapacityOverride,
    updateThemeSettings,
    updateDashboardSettings,
    updateBandwidthSettings,
    updateCurrentUserProfile,
    enableNotifications,
  };

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
};

export function useAppStore(): AppStoreContextValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppStoreProvider');
  return ctx;
}
