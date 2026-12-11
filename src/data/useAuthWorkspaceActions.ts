import React, { useCallback } from 'react';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { MAX_WORKSPACE_MEMBERS } from '../types/models';
import { createSeedData, HouseholdStateSnapshot } from './seedData';
import {
  getFirebaseAuth,
  getFirebaseFunctions,
  getGoogleProvider,
} from '../lib/firebase';
import { clearAndroidNativeState, isNativeAndroid } from '../lib/androidBridge';
import { clearStoredCalendarToken } from '../lib/googleCalendar';
import { captureAppError } from '../lib/monitoring';
import {
  ACTIVE_USER_KEY,
  createDefaultUserProfile,
  createEmptyLiveSnapshot,
  makeId,
  MEMBER_COLORS,
} from './storeHelpers';

export interface UseAuthWorkspaceActionsArgs {
  isLiveFirebase: boolean;
  firebaseUser: FirebaseUser | null;
  currentUserUid: string;
  activeHouseholdId: string;
  memberCount: number;
  snapshotRef: React.MutableRefObject<HouseholdStateSnapshot>;
  setSnapshot: React.Dispatch<React.SetStateAction<HouseholdStateSnapshot>>;
  setDemoUid: React.Dispatch<React.SetStateAction<string>>;
  setPreviewOverride: React.Dispatch<React.SetStateAction<boolean>>;
  setCalendarTokenVersion: React.Dispatch<React.SetStateAction<number>>;
  pushToast: (message: string, undoLabel?: string, onUndo?: () => void) => void;
}

export function useAuthWorkspaceActions({
  isLiveFirebase,
  firebaseUser,
  currentUserUid,
  activeHouseholdId,
  memberCount,
  snapshotRef,
  setSnapshot,
  setDemoUid,
  setPreviewOverride,
  setCalendarTokenVersion,
  pushToast,
}: UseAuthWorkspaceActionsArgs) {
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
    [snapshotRef, setDemoUid, pushToast]
  );

  const addDemoMember = useCallback(
    (displayName: string, email: string): boolean => {
      const trimmedName = displayName.trim();
      const trimmedEmail = email.trim();
      if (!trimmedName) return false;
      if (memberCount >= MAX_WORKSPACE_MEMBERS) {
        pushToast(`Workspaces support up to ${MAX_WORKSPACE_MEMBERS} members`);
        return false;
      }
      const uid = makeId('user');
      const color = MEMBER_COLORS[memberCount % MEMBER_COLORS.length];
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
      pushToast(`Added ${trimmedName} to workspace (${memberCount + 1}/${MAX_WORKSPACE_MEMBERS})`);
      return true;
    },
    [memberCount, activeHouseholdId, setSnapshot, pushToast]
  );

  const removeDemoMember = useCallback(
    (uid: string) => {
      if (uid === currentUserUid) return;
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
    [currentUserUid, snapshotRef, setSnapshot, pushToast]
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
  }, [setCalendarTokenVersion, setPreviewOverride, setSnapshot, pushToast]);

  const deleteMyAccount = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    clearStoredCalendarToken();
    setCalendarTokenVersion((v) => v + 1);

    if (!isLiveFirebase || !firebaseUser) {
      setSnapshot(createSeedData());
      setDemoUid('user-alex');
      pushToast('Preview data cleared');
      return { ok: true };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const msg = 'You appear to be offline. Reconnect to the internet before deleting your account.';
      pushToast(msg);
      return { ok: false, error: msg };
    }

    const fns = getFirebaseFunctions();
    if (!fns) {
      const msg = 'Account deletion service is currently unavailable. Please try again later.';
      pushToast(msg);
      return { ok: false, error: msg };
    }

    try {
      const callable = httpsCallable<Record<string, never>, { ok: boolean }>(
        fns,
        'deleteUserAccount'
      );
      const res = await callable({});
      if (!res.data?.ok) {
        throw new Error('Server did not confirm account deletion.');
      }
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
    } catch (err) {
      captureAppError(err, { area: 'delete_account' });
      const msg = err instanceof Error ? err.message : 'Could not delete account right now';
      pushToast(msg);
      return { ok: false, error: msg };
    }
  }, [firebaseUser, isLiveFirebase, setCalendarTokenVersion, setDemoUid, setPreviewOverride, setSnapshot, pushToast]);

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

  const rotateInviteCode = useCallback(async (): Promise<string | null> => {
    if (!isLiveFirebase || !firebaseUser) {
      pushToast('Preview mode is active — invite code rotation is available when signed in.');
      return null;
    }
    const functions = getFirebaseFunctions();
    if (!functions) {
      pushToast('Workspace service unavailable — please check your connection');
      return null;
    }
    try {
      const rotateFn = httpsCallable<Record<string, never>, { ok: boolean; inviteCode: string }>(
        functions,
        'rotateWorkspaceInviteCode'
      );
      const res = await rotateFn({});
      const nextCode = res.data?.inviteCode || null;
      if (nextCode) {
        pushToast(`Invite code rotated to ${nextCode} — previous code expired`);
      }
      return nextCode;
    } catch (err) {
      captureAppError(err, { area: 'rotate_invite_code' });
      const msg = err instanceof Error ? err.message : 'Could not rotate invite code right now';
      pushToast(msg);
      return null;
    }
  }, [isLiveFirebase, firebaseUser, pushToast]);

  const resetDemoData = useCallback(() => {
    const fresh = createSeedData();
    setSnapshot(fresh);
    setDemoUid('user-alex');
    pushToast('Reset workspace to fresh sample data');
  }, [setSnapshot, setDemoUid, pushToast]);

  return {
    switchDemoUser,
    addDemoMember,
    removeDemoMember,
    signInWithGoogle,
    signOutGoogle,
    deleteMyAccount,
    joinHouseholdByCode,
    rotateInviteCode,
    resetDemoData,
  };
}
