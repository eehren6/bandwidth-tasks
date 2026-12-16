import React, { useEffect } from 'react';
import { getRedirectResult, onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import {
  CalendarEventItem,
  DailyCapacityOverride,
  Household,
  Note,
  NoteList,
  Tag,
  Task,
  TaskList,
  UserProfile,
} from '../types/models';
import { HouseholdStateSnapshot } from './seedData';
import { getFirebaseAuth, getFirebaseDb, isFirebaseConfigured } from '../lib/firebase';
import { captureAppError } from '../lib/monitoring';
import {
  normalizeNote,
  normalizeNoteList,
  normalizeTask,
  normalizeTaskList,
  normalizeUserProfile,
} from '../lib/normalize';
import {
  createDefaultUserProfile,
  createEmptyLiveSnapshot,
  stripUndefined,
} from './storeHelpers';

function generateSecureInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const length = 10;
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `BW-${code}`;
}

interface UseFirestoreSubscriptionsArgs {
  isLiveFirebase: boolean;
  firebaseUser: FirebaseUser | null;
  previewOverrideRef: React.MutableRefObject<boolean>;
  setFirebaseUser: React.Dispatch<React.SetStateAction<FirebaseUser | null>>;
  setAuthLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setPreviewOverride: React.Dispatch<React.SetStateAction<boolean>>;
  setTasksHydrated: React.Dispatch<React.SetStateAction<boolean>>;
  setSnapshot: React.Dispatch<React.SetStateAction<HouseholdStateSnapshot>>;
  pushToast: (message: string) => void;
}

export function useFirestoreSubscriptions({
  isLiveFirebase,
  firebaseUser,
  previewOverrideRef,
  setFirebaseUser,
  setAuthLoading,
  setPreviewOverride,
  setTasksHydrated,
  setSnapshot,
  pushToast,
}: UseFirestoreSubscriptionsArgs): void {
  // Listen to Firebase Auth state & bootstrap first-time workspace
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
            const defaultHhId = `ws-${user.uid.slice(0, 8)}`;
            // Never overwrite an existing household (e.g., if another member remained after account reset)
            let hhId = defaultHhId;
            try {
              const existingHhSnap = await getDoc(doc(db, 'households', defaultHhId));
              if (existingHhSnap.exists()) {
                hhId = `ws-${user.uid.slice(0, 8)}-${Date.now().toString(36)}`;
              }
            } catch {
              // Permission denied means the household exists and belongs to other members — allocate a fresh ID
              hhId = `ws-${user.uid.slice(0, 8)}-${Date.now().toString(36)}`;
            }
            const inviteCode = generateSecureInviteCode();
            const displayName = user.displayName || user.email?.split('@')[0] || 'User';
            const newProfile = createDefaultUserProfile({
              uid: user.uid,
              displayName,
              email: user.email || '',
              householdId: hhId,
              photoURL: user.photoURL || undefined,
              shareTasksWithGroup: false,
            });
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
  }, [
    previewOverrideRef,
    pushToast,
    setAuthLoading,
    setFirebaseUser,
    setPreviewOverride,
    setSnapshot,
    setTasksHydrated,
  ]);

  // Subscribe to real-time Firestore collections using static-rule-provable queries
  useEffect(() => {
    if (!isLiveFirebase || !firebaseUser) return;
    const db = getFirebaseDb();
    if (!db) return;

    let subscribedHouseholdId: string | null = null;
    const householdCleanups: Array<() => void> = [];
    const runHouseholdCleanups = () => {
      while (householdCleanups.length) {
        householdCleanups.pop()?.();
      }
    };

    const onListenerError = (name: string) => (err: Error) => {
      console.error(`Firestore listener error (${name}):`, err);
      captureAppError(err, { area: 'firestore_listener', listener: name });
    };

    const unsubCal = onSnapshot(
      query(collection(db, 'calendarEvents'), where('uid', '==', firebaseUser.uid)),
      (qs) => {
        setSnapshot((prev) => ({
          ...prev,
          calendarEvents: qs.docs.map((d) => d.data() as CalendarEventItem),
        }));
      },
      onListenerError('calendarEvents')
    );
    const unsubOverrides = onSnapshot(
      query(collection(db, 'dailyOverrides'), where('uid', '==', firebaseUser.uid)),
      (qs) => {
        setSnapshot((prev) => ({
          ...prev,
          dailyOverrides: qs.docs.map((d) => d.data() as DailyCapacityOverride),
        }));
      },
      onListenerError('dailyOverrides')
    );

    const unsubMe = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (meSnap) => {
      if (!meSnap.exists()) return;
      const me = normalizeUserProfile(meSnap.data() as Partial<UserProfile>, firebaseUser.uid);
      const hhId = me.householdId;

      setSnapshot((prev) => ({
        ...prev,
        users: { ...prev.users, [me.uid]: me },
      }));

      if (!hhId || hhId === subscribedHouseholdId) {
        return;
      }
      subscribedHouseholdId = hhId;
      runHouseholdCleanups();

      householdCleanups.push(
        onSnapshot(
          doc(db, 'households', hhId),
          (hhSnap) => {
            if (hhSnap.exists()) {
              const hhData = hhSnap.data() as Household;
              setSnapshot((prev) => ({ ...prev, household: hhData }));
            }
          },
          onListenerError('household')
        )
      );

      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'users'), where('householdId', '==', hhId)),
          (qs) => {
            const usersMap: Record<string, UserProfile> = {};
            qs.forEach((d) => {
              usersMap[d.id] = normalizeUserProfile(d.data() as Partial<UserProfile>, d.id);
            });
            setSnapshot((prev) => ({ ...prev, users: usersMap }));
          },
          onListenerError('householdUsers')
        )
      );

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
            qs.docs.forEach((d) =>
              sharedLists.set(d.id, normalizeTaskList(d.data() as Partial<TaskList>, d.id))
            );
            emitLists();
          },
          onListenerError('sharedLists')
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'lists'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedLists.clear();
            qs.docs.forEach((d) =>
              ownedLists.set(d.id, normalizeTaskList(d.data() as Partial<TaskList>, d.id))
            );
            emitLists();
          },
          onListenerError('ownedLists')
        )
      );

      const sharedNoteLists = new Map<string, NoteList>();
      const ownedNoteLists = new Map<string, NoteList>();
      const emitNoteLists = () => {
        const merged = new Map<string, NoteList>([...sharedNoteLists, ...ownedNoteLists]);
        const sorted = Array.from(merged.values()).sort((a, b) => a.order - b.order);
        setSnapshot((prev) => ({ ...prev, noteLists: sorted }));
      };
      householdCleanups.push(
        onSnapshot(
          query(
            collection(db, 'noteLists'),
            where('householdId', '==', hhId),
            where('isPrivate', '==', false)
          ),
          (qs) => {
            sharedNoteLists.clear();
            qs.docs.forEach((d) =>
              sharedNoteLists.set(d.id, normalizeNoteList(d.data() as Partial<NoteList>, d.id))
            );
            emitNoteLists();
          },
          onListenerError('sharedNoteLists')
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'noteLists'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedNoteLists.clear();
            qs.docs.forEach((d) =>
              ownedNoteLists.set(d.id, normalizeNoteList(d.data() as Partial<NoteList>, d.id))
            );
            emitNoteLists();
          },
          onListenerError('ownedNoteLists')
        )
      );

      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tags'), where('householdId', '==', hhId)),
          (qs) => {
            setSnapshot((prev) => ({ ...prev, tags: qs.docs.map((d) => d.data() as Tag) }));
          },
          onListenerError('tags')
        )
      );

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
            qs.docs.forEach((d) => sharedTasks.set(d.id, normalizeTask(d.data() as Partial<Task>, d.id)));
            sharedReady = true;
            emitTasks();
          },
          (err) => {
            onListenerError('sharedTasks')(err);
            sharedReady = true;
            emitTasks();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tasks'), where('householdId', '==', hhId), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedTasks.clear();
            qs.docs.forEach((d) => ownedTasks.set(d.id, normalizeTask(d.data() as Partial<Task>, d.id)));
            ownedReady = true;
            emitTasks();
          },
          (err) => {
            onListenerError('ownedTasks')(err);
            ownedReady = true;
            emitTasks();
          }
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'tasks'), where('householdId', '==', hhId), where('assigneeId', '==', firebaseUser.uid)),
          (qs) => {
            assignedTasks.clear();
            qs.docs.forEach((d) => assignedTasks.set(d.id, normalizeTask(d.data() as Partial<Task>, d.id)));
            assignedReady = true;
            emitTasks();
          },
          (err) => {
            onListenerError('assignedTasks')(err);
            assignedReady = true;
            emitTasks();
          }
        )
      );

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
            qs.docs.forEach((d) => sharedNotes.set(d.id, normalizeNote(d.data() as Partial<Note>, d.id)));
            emitNotes();
          },
          onListenerError('sharedNotes')
        )
      );
      householdCleanups.push(
        onSnapshot(
          query(collection(db, 'notes'), where('ownerId', '==', firebaseUser.uid)),
          (qs) => {
            ownedNotes.clear();
            qs.docs.forEach((d) => ownedNotes.set(d.id, normalizeNote(d.data() as Partial<Note>, d.id)));
            emitNotes();
          },
          onListenerError('ownedNotes')
        )
      );
    },
      onListenerError('currentUser')
    );

    return () => {
      unsubMe();
      unsubCal();
      unsubOverrides();
      runHouseholdCleanups();
    };
  }, [isLiveFirebase, firebaseUser, setSnapshot, setTasksHydrated]);
}
