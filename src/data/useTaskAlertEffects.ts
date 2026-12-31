import { useEffect, useRef } from 'react';
import { Note, Task, UserProfile } from '../types/models';
import { showAndroidNotification } from '../lib/androidBridge';
import { showLocalBrowserNotification } from '../lib/notifications';
import { isEditorOpen } from '../lib/activeEditorRegistry';
import {
  getSharedNoteParticipantUids,
  getSharedTaskParticipantUids,
} from '../lib/realtimeMerge';

const FOREGROUND_SHARED_UPDATE_COOLDOWN_MS = 2 * 60 * 1000;

interface UseTaskAlertEffectsArgs {
  tasksHydrated: boolean;
  currentUserUid: string;
  pendingAssignedTasks: Task[];
  visibleTasks: Task[];
  visibleNotes: Note[];
  users: Record<string, UserProfile>;
  pushToast: (message: string) => void;
}

export function useTaskAlertEffects({
  tasksHydrated,
  currentUserUid,
  pendingAssignedTasks,
  visibleTasks,
  visibleNotes,
  users,
  pushToast,
}: UseTaskAlertEffectsArgs): void {
  const lastNotifUidRef = useRef<string>(currentUserUid);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const hasInitializedRef = useRef<boolean>(false);
  const notifiedWatchedDoneRef = useRef<Set<string>>(new Set());
  const watchedInitializedRef = useRef<boolean>(false);
  const prevAssignStatusRef = useRef<Map<string, string | undefined>>(new Map());
  const assignRespInitRef = useRef<boolean>(false);
  const prevNoteUpdatedAtRef = useRef<Map<string, string>>(new Map());
  const notesInitRef = useRef<boolean>(false);
  const prevTaskUpdatedAtRef = useRef<Map<string, string>>(new Map());
  const tasksUpdateInitRef = useRef<boolean>(false);
  const lastAlertedAtRef = useRef<Map<string, number>>(new Map());

  if (lastNotifUidRef.current !== currentUserUid || !tasksHydrated) {
    if (lastNotifUidRef.current !== currentUserUid) {
      lastNotifUidRef.current = currentUserUid;
    }
    notifiedIdsRef.current.clear();
    hasInitializedRef.current = false;
    notifiedWatchedDoneRef.current.clear();
    watchedInitializedRef.current = false;
    prevAssignStatusRef.current.clear();
    assignRespInitRef.current = false;
    prevNoteUpdatedAtRef.current.clear();
    notesInitRef.current = false;
    prevTaskUpdatedAtRef.current.clear();
    tasksUpdateInitRef.current = false;
    lastAlertedAtRef.current.clear();
  }

  // 1. Incoming task assigned to currentUser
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
        const sender = users[task.assignedByUid || task.ownerId];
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
  }, [tasksHydrated, pendingAssignedTasks, users, pushToast]);

  // 2. Watched task completed by its assignee
  useEffect(() => {
    if (!tasksHydrated) return;
    const completedWatched = visibleTasks.filter(
      (t) =>
        t.status === 'done' &&
        t.assigneeId !== currentUserUid &&
        Array.isArray(t.watcherUids) &&
        t.watcherUids.includes(currentUserUid)
    );
    if (!watchedInitializedRef.current) {
      completedWatched.forEach((t) => notifiedWatchedDoneRef.current.add(t.id));
      watchedInitializedRef.current = true;
      return;
    }
    for (const task of completedWatched) {
      if (!notifiedWatchedDoneRef.current.has(task.id)) {
        notifiedWatchedDoneRef.current.add(task.id);
        const completer = users[task.assigneeId];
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
  }, [tasksHydrated, visibleTasks, currentUserUid, users, pushToast]);

  // 3. Outgoing assigned task accepted or declined by teammate
  useEffect(() => {
    if (!tasksHydrated) return;
    const outgoing = visibleTasks.filter((t) => t.assignedByUid === currentUserUid);
    if (!assignRespInitRef.current) {
      outgoing.forEach((t) => prevAssignStatusRef.current.set(t.id, t.assignmentStatus));
      assignRespInitRef.current = true;
      return;
    }

    for (const task of outgoing) {
      const prevStatus = prevAssignStatusRef.current.get(task.id);
      const currStatus = task.assignmentStatus;
      if (prevStatus === 'pending' && currStatus === 'accepted' && task.assigneeId !== currentUserUid) {
        const assignee = users[task.assigneeId];
        const assigneeName = assignee?.displayName || 'Your teammate';
        const watching = Array.isArray(task.watcherUids) && task.watcherUids.includes(currentUserUid);
        const body = watching
          ? `${assigneeName} accepted "${task.title}" (you'll be notified when done)`
          : `${assigneeName} accepted "${task.title}"`;
        pushToast(body);
        showLocalBrowserNotification(`Task Accepted by ${assigneeName}`, body);
        showAndroidNotification(`Task Accepted by ${assigneeName}`, body);
      } else if (prevStatus === 'pending' && currStatus === 'declined') {
        const decliner = users[task.declinedByUid || ''];
        const declinerName = decliner?.displayName || 'Your teammate';
        const reason = task.declineReason ? ` — ${task.declineReason}` : '';
        const body = `${declinerName} declined "${task.title}"${reason}`;
        pushToast(body);
        showLocalBrowserNotification(`Task Declined by ${declinerName}`, body);
        showAndroidNotification(`Task Declined by ${declinerName}`, body);
      }
      prevAssignStatusRef.current.set(task.id, currStatus);
    }
  }, [tasksHydrated, visibleTasks, currentUserUid, users, pushToast]);

  // 4. Shared Note updated by another workspace member (suppressed if currently open)
  useEffect(() => {
    if (!tasksHydrated) return;
    if (!notesInitRef.current) {
      visibleNotes.forEach((n) => prevNoteUpdatedAtRef.current.set(n.id, n.updatedAt));
      notesInitRef.current = true;
      return;
    }

    const nowMs = Date.now();
    for (const note of visibleNotes) {
      const prevUpdatedAt = prevNoteUpdatedAtRef.current.get(note.id);
      if (prevUpdatedAt === note.updatedAt) continue;
      prevNoteUpdatedAtRef.current.set(note.id, note.updatedAt);

      if (!prevUpdatedAt) continue;
      if (!note.updatedByUid || note.updatedByUid === currentUserUid || note.updatedByUid === 'system') continue;
      const participants = getSharedNoteParticipantUids(note);
      if (!participants.includes(currentUserUid)) continue;
      if (isEditorOpen('note', note.id)) continue;

      const cooldownKey = `note:${note.id}`;
      const lastAlerted = lastAlertedAtRef.current.get(cooldownKey) || 0;
      if (nowMs - lastAlerted < FOREGROUND_SHARED_UPDATE_COOLDOWN_MS) continue;
      lastAlertedAtRef.current.set(cooldownKey, nowMs);

      const editor = users[note.updatedByUid];
      const editorName = editor?.displayName || 'A teammate';
      const body = `${editorName} updated "${note.title}"`;
      pushToast(body);
      showLocalBrowserNotification(`Shared Note Updated`, body);
      showAndroidNotification(`Shared Note Updated`, body);
    }
  }, [tasksHydrated, visibleNotes, currentUserUid, users, pushToast]);

  // 5. Shared Task updated by another workspace member (suppressed if currently open)
  useEffect(() => {
    if (!tasksHydrated) return;
    if (!tasksUpdateInitRef.current) {
      visibleTasks.forEach((t) => prevTaskUpdatedAtRef.current.set(t.id, t.updatedAt));
      tasksUpdateInitRef.current = true;
      return;
    }

    const nowMs = Date.now();
    for (const task of visibleTasks) {
      const prevUpdatedAt = prevTaskUpdatedAtRef.current.get(task.id);
      if (prevUpdatedAt === task.updatedAt) continue;
      prevTaskUpdatedAtRef.current.set(task.id, task.updatedAt);

      if (!prevUpdatedAt) continue;
      if (!task.updatedByUid || task.updatedByUid === currentUserUid || task.updatedByUid === 'system') continue;
      const participants = getSharedTaskParticipantUids(task);
      if (!participants.includes(currentUserUid)) continue;
      if (isEditorOpen('task', task.id)) continue;
      // Skip states already covered by dedicated assignment/completion/accept-decline alerts above
      if (task.assignmentStatus === 'pending' && task.assigneeId === currentUserUid) continue;
      if (
        task.assignedByUid === currentUserUid &&
        (task.assignmentStatus === 'accepted' || task.assignmentStatus === 'declined')
      ) {
        continue;
      }
      if (
        task.status === 'done' &&
        Array.isArray(task.watcherUids) &&
        task.watcherUids.includes(currentUserUid)
      ) {
        continue;
      }

      const cooldownKey = `task:${task.id}`;
      const lastAlerted = lastAlertedAtRef.current.get(cooldownKey) || 0;
      if (nowMs - lastAlerted < FOREGROUND_SHARED_UPDATE_COOLDOWN_MS) continue;
      lastAlertedAtRef.current.set(cooldownKey, nowMs);

      const editor = users[task.updatedByUid];
      const editorName = editor?.displayName || 'A teammate';
      const body = `${editorName} updated "${task.title}"`;
      pushToast(body);
      showLocalBrowserNotification(`Shared Task Updated`, body);
      showAndroidNotification(`Shared Task Updated`, body);
    }
  }, [tasksHydrated, visibleTasks, currentUserUid, users, pushToast]);
}
