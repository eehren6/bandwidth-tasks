import React, { useEffect, useRef, useState } from 'react';
import {
  ComplexityLevel,
  NoteAttachment,
  RecurrenceEditScope,
  RecurrenceMode,
  RecurrenceRule,
  RecurrenceUnit,
  Subtask,
  Task,
  TaskPriority,
  TaskReminder,
} from '../types/models';
import { useAppStore } from '../data/store';
import { buildChangedFieldsPatch } from '../data/storeHelpers';
import { calculateDefaultBandwidth, COMPLEXITY_META } from '../lib/bandwidth';
import { getTaskPriority, PRIORITY_META, PRIORITY_ORDER } from '../lib/taskSorting';
import { getMetricTerminology } from '../config/terminology';
import { formatRecurrenceSummary } from '../lib/recurrence';
import { formatCreatedDateTime, formatDateTimeShort, getTodayString, getTomorrowString } from '../lib/dateUtils';
import { resolveListDefaults } from '../lib/listDefaults';
import { openExternalUrl, shareTextOut } from '../lib/androidBridge';
import { formatTaskForShare } from '../lib/shareFormat';
import { deleteNoteImageFromStorage, uploadNoteImage } from '../lib/storage';
import { computeStoragePathsToDeleteOnCommit } from '../lib/attachmentReconciliation';
import { MemberPickerChips } from './MemberPickerChips';
import { Icon } from './Icon';
import { ImageLightbox, ModalDialog } from './ModalDialog';
import { RecurringScopeDialog } from './RecurringScopeDialog';
import { LiveSyncBadge, RealtimeConflictBanner } from './RealtimeSyncBanner';
import { registerOpenEditor } from '../lib/activeEditorRegistry';
import {
  ConflictResolutionStrategy,
  extractTaskEditableFields,
  getSharedTaskParticipantUids,
  hasRemoteTaskContentChange,
  mergeTask3Way,
  preserveRemoteSentFlags,
  resolveConflicts,
  TaskEditableFields,
  ThreeWayMergeResult,
} from '../lib/realtimeMerge';

interface TaskEditorDialogProps {
  existingTask?: Task | null;
  prefill?: {
    title?: string;
    notes?: string;
    attachments?: NoteAttachment[];
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    priority?: TaskPriority;
    assigneeId?: string;
    assigneeIds?: string[];
    listId?: string;
    scheduledDate?: string | null;
    scheduledTime?: string | null;
    tagIds?: string[];
    bandwidthOverridePct?: number | null;
    isSomeday?: boolean;
  };
  onClose: () => void;
}

const WEEKDAY_BUTTONS = [
  { idx: 0, label: 'S' },
  { idx: 1, label: 'M' },
  { idx: 2, label: 'T' },
  { idx: 3, label: 'W' },
  { idx: 4, label: 'T' },
  { idx: 5, label: 'F' },
  { idx: 6, label: 'S' },
];

const COMPLEXITY_LIST: ComplexityLevel[] = ['low', 'medium', 'high', 'draining'];
const DURATION_PRESETS = [15, 30, 45, 60, 90, 120];

const SECTION_BADGES = {
  details: { icon: 'edit_note', color: '#4f46e5', bg: 'rgba(79, 70, 229, 0.12)' },
  bandwidth: { icon: 'speed', color: '#1a73e8', bg: 'rgba(26, 115, 232, 0.12)' },
  schedule: { icon: 'calendar_today', color: '#0d9488', bg: 'rgba(13, 148, 136, 0.12)' },
  organization: { icon: 'folder_open', color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.12)' },
  subtasks: { icon: 'checklist', color: '#16a34a', bg: 'rgba(22, 163, 74, 0.12)' },
  recurrence: { icon: 'repeat', color: '#d97706', bg: 'rgba(217, 119, 6, 0.14)' },
} as const;

const SectionBadge: React.FC<{ kind: keyof typeof SECTION_BADGES }> = ({ kind }) => {
  const meta = SECTION_BADGES[kind];
  return (
    <span
      className="editor-section-badge"
      style={{ background: meta.bg, color: meta.color }}
      aria-hidden="true"
    >
      <Icon name={meta.icon} size={17} />
    </span>
  );
};

export const TaskEditorDialog: React.FC<TaskEditorDialogProps> = ({
  existingTask,
  prefill,
  onClose,
}) => {
  const {
    household,
    currentUser,
    allMembers,
    visibleLists,
    visibleTasks: tasks,
    visibleNotes: allNotes,
    tags,
    createTask,
    updateTask,
    deleteTask,
    createTag,
    pushToast,
  } = useAppStore();

  const metric = getMetricTerminology(currentUser.bandwidth.metricName);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const shouldAutoFocusTitle =
    !existingTask && Boolean(currentUser.dashboard.autoOpenKeyboardOnNewTask);

  useEffect(() => {
    if (!shouldAutoFocusTitle) return;
    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [shouldAutoFocusTitle]);

  const [title, setTitle] = useState(existingTask?.title ?? prefill?.title ?? '');
  const [notes, setNotes] = useState(existingTask?.notes ?? prefill?.notes ?? '');
  const [attachments, setAttachments] = useState<NoteAttachment[]>(
    existingTask?.attachments ?? prefill?.attachments ?? []
  );
  const initialAttachmentsRef = useRef<NoteAttachment[]>(existingTask?.attachments ?? []);
  const [unsavedUploads, setUnsavedUploads] = useState<string[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploadingImage = uploadingCount > 0;
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const initialListId = existingTask?.listId ?? prefill?.listId ?? visibleLists[0]?.id ?? '';
  const initialList = visibleLists.find((l) => l.id === initialListId);
  const initialListDefaults = !existingTask
    ? resolveListDefaults(initialList, {
        todayStr: getTodayString(),
        tomorrowStr: getTomorrowString(),
        currentUserUid: currentUser.uid,
        validMemberUids: allMembers.map((m) => m.uid),
        validTagIds: tags.map((t) => t.id),
      })
    : null;

  const touchedDefaultsRef = useRef({
    complexity: prefill?.complexity !== undefined && prefill.complexity !== null,
    schedule: prefill?.isSomeday !== undefined || prefill?.scheduledDate !== undefined,
    assignee: Boolean(prefill?.assigneeId || (prefill?.assigneeIds && prefill.assigneeIds.length > 0)),
    tags: Boolean(prefill?.tagIds && prefill.tagIds.length > 0),
  });

  const [listId, setListId] = useState(initialListId);
  const [isPrivate, setIsPrivate] = useState(
    existingTask?.isPrivate ?? Boolean(initialList?.isPrivate)
  );
  const [assigneeIds, setAssigneeIds] = useState<string[]>(() => {
    if (existingTask) return [existingTask.assigneeId];
    if (prefill?.assigneeIds && prefill.assigneeIds.length > 0) return prefill.assigneeIds;
    if (prefill?.assigneeId) return [prefill.assigneeId];
    if (initialListDefaults?.hasAssigneeDefault && initialListDefaults.assigneeId) {
      return [initialListDefaults.assigneeId];
    }
    return [currentUser.uid];
  });
  const [assignMultiple, setAssignMultiple] = useState<boolean>(
    () => !existingTask && Boolean(prefill?.assigneeIds && prefill.assigneeIds.length > 1)
  );
  const [isSomeday, setIsSomeday] = useState<boolean>(() => {
    if (existingTask) return Boolean(existingTask.isSomeday);
    if (prefill?.isSomeday !== undefined) return Boolean(prefill.isSomeday);
    if (prefill?.scheduledDate !== undefined) return false;
    return Boolean(initialListDefaults?.hasScheduleDefault && initialListDefaults.isSomeday);
  });
  const [scheduledDate, setScheduledDate] = useState<string>(() => {
    if (existingTask) return existingTask.isSomeday ? '' : existingTask.scheduledDate ?? '';
    if (prefill?.isSomeday) return '';
    if (prefill?.scheduledDate !== undefined) return prefill.scheduledDate ?? '';
    if (initialListDefaults?.hasScheduleDefault) {
      return initialListDefaults.isSomeday ? '' : initialListDefaults.scheduledDate;
    }
    return getTodayString();
  });
  const [scheduledTime, setScheduledTime] = useState(
    existingTask?.isSomeday || prefill?.isSomeday
      ? ''
      : existingTask?.scheduledTime ?? prefill?.scheduledTime ?? ''
  );
  const [durationMinutes, setDurationMinutes] = useState<number | null>(
    existingTask?.durationMinutes ?? prefill?.durationMinutes ?? null
  );
  const [complexity, setComplexity] = useState<ComplexityLevel | null>(() => {
    if (existingTask) return existingTask.complexity ?? null;
    if (prefill?.complexity !== undefined && prefill.complexity !== null) return prefill.complexity;
    return initialListDefaults?.hasComplexityDefault ? initialListDefaults.complexity : null;
  });
  const [priority, setPriority] = useState<TaskPriority>(
    existingTask ? getTaskPriority(existingTask) : prefill?.priority ?? 'none'
  );
  const [bandwidthOverride, setBandwidthOverride] = useState<number | null>(
    existingTask?.bandwidthOverridePct ?? prefill?.bandwidthOverridePct ?? null
  );
  const [tagIds, setTagIds] = useState<string[]>(() => {
    if (existingTask) return existingTask.tagIds;
    if (prefill?.tagIds && prefill.tagIds.length > 0) return prefill.tagIds;
    return initialListDefaults?.hasTagsDefault ? initialListDefaults.tagIds : [];
  });
  const [tagPopupOpen, setTagPopupOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#1a73e8');

  // Subtasks
  const [subtasks, setSubtasks] = useState<Subtask[]>(existingTask?.subtasks ?? []);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');

  // Recurrence
  const [hasRecurrence, setHasRecurrence] = useState<boolean>(Boolean(existingTask?.recurrence));
  const [recMode, setRecMode] = useState<RecurrenceMode>(existingTask?.recurrence?.mode ?? 'fixed');
  const [recInterval, setRecInterval] = useState<number>(existingTask?.recurrence?.interval ?? 1);
  const [recUnit, setRecUnit] = useState<RecurrenceUnit>(existingTask?.recurrence?.unit ?? 'weeks');
  const [recWeekdays, setRecWeekdays] = useState<number[] | undefined>(
    existingTask?.recurrence ? existingTask.recurrence.weekdays : [1, 3, 5]
  );
  const [recEndDate, setRecEndDate] = useState<string>(existingTask?.recurrence?.endDate ?? '');

  // Reminders (supports notifying partner or self!)
  const [reminders, setReminders] = useState<TaskReminder[]>(existingTask?.reminders ?? []);
  const [remDateTime, setRemDateTime] = useState<string>(
    `${scheduledDate || getTodayString()}T09:00`
  );
  const [remTargetUid, setRemTargetUid] = useState<string>(assigneeIds[0] || currentUser.uid);
  const [remNote, setRemNote] = useState<string>('');
  const [scopePromptMode, setScopePromptMode] = useState<'edit' | 'delete' | null>(null);
  const [pendingEditData, setPendingEditData] = useState<{
    basePayload: Partial<Task> & { title: string };
    effectiveAssignees: string[];
    sharedMeta: string[] | undefined;
  } | null>(null);

  const isExistingRepeatingTask = Boolean(
    existingTask && (existingTask.recurrence || existingTask.recurrenceSeriesId)
  );

  const autoPct = calculateDefaultBandwidth(durationMinutes, complexity, currentUser.bandwidth);
  const effectivePct = bandwidthOverride ?? autoPct;

  const resolvedAnchorDay: number | undefined = (() => {
    if (recMode !== 'fixed' || (recUnit !== 'months' && recUnit !== 'years')) {
      return undefined;
    }
    if (
      existingTask?.recurrence?.anchorDay !== undefined &&
      scheduledDate === (existingTask.scheduledDate ?? '')
    ) {
      return existingTask.recurrence.anchorDay;
    }
    const day = Number((scheduledDate || '').slice(8, 10));
    return Number.isFinite(day) && day >= 1 && day <= 31 ? day : undefined;
  })();

  const builtRecurrence: RecurrenceRule | null = hasRecurrence
    ? {
        mode: recMode,
        interval: Math.max(1, recInterval || 1),
        unit: recUnit,
        weekdays: recMode === 'fixed' && recUnit === 'weeks' ? recWeekdays : undefined,
        ...(resolvedAnchorDay !== undefined ? { anchorDay: resolvedAnchorDay } : {}),
        endDate: recEndDate || null,
      }
    : null;

  const toggleWeekday = (dayIdx: number) => {
    setRecWeekdays((prev) => {
      const current = prev ?? [];
      return current.includes(dayIdx)
        ? current.length > 1
          ? current.filter((d) => d !== dayIdx)
          : current
        : [...current, dayIdx].sort((a, b) => a - b);
    });
  };

  const liveTask = existingTask ? tasks.find((t) => t.id === existingTask.id) : undefined;
  const isSharedLive = Boolean(
    existingTask &&
      getSharedTaskParticipantUids({
        isPrivate,
        ownerId: existingTask.ownerId,
        assigneeId: assigneeIds[0] || existingTask.assigneeId,
        sharedAssigneeIds: assigneeIds.length > 1 ? assigneeIds : existingTask.sharedAssigneeIds,
        watcherUids: existingTask.watcherUids,
      }).length >= 2
  );
  const baseFieldsRef = useRef<TaskEditableFields | null>(
    existingTask ? extractTaskEditableFields(existingTask) : null
  );
  const lastSyncedUpdatedAtRef = useRef<string>(existingTask?.updatedAt || '');
  const highlightTimerRef = useRef<number | null>(null);
  const syncLabelTimerRef = useRef<number | null>(null);
  const [lastRemoteSyncLabel, setLastRemoteSyncLabel] = useState<string | null>(null);
  const [highlightedSubtaskIds, setHighlightedSubtaskIds] = useState<string[]>([]);
  const [pendingConflict, setPendingConflict] = useState<{
    editorName: string;
    mergeResult: ThreeWayMergeResult<TaskEditableFields>;
    remoteTask: Task;
    isPreSavePrompt: boolean;
  } | null>(null);

  const localFieldsRef = useRef<TaskEditableFields>({
    title,
    notes,
    listId,
    isPrivate,
    assigneeId: assigneeIds[0] || currentUser.uid,
    scheduledDate: isSomeday ? null : scheduledDate || null,
    scheduledTime: isSomeday ? null : scheduledTime || null,
    isSomeday,
    durationMinutes,
    complexity,
    priority,
    bandwidthOverridePct: bandwidthOverride,
    tagIds,
    subtasks,
    attachments,
    reminders,
    recurrence: builtRecurrence,
  });
  localFieldsRef.current = {
    title,
    notes,
    listId,
    isPrivate,
    assigneeId: assigneeIds[0] || currentUser.uid,
    scheduledDate: isSomeday ? null : scheduledDate || null,
    scheduledTime: isSomeday ? null : scheduledTime || null,
    isSomeday,
    durationMinutes,
    complexity,
    priority,
    bandwidthOverridePct: bandwidthOverride,
    tagIds,
    subtasks,
    attachments,
    reminders,
    recurrence: builtRecurrence,
  };

  useEffect(() => {
    if (!existingTask?.id) return;
    return registerOpenEditor('task', existingTask.id);
  }, [existingTask?.id]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (syncLabelTimerRef.current !== null) window.clearTimeout(syncLabelTimerRef.current);
    };
  }, []);

  const applyTaskFieldsToState = (fields: TaskEditableFields) => {
    setTitle(fields.title);
    setNotes(fields.notes);
    setListId(fields.listId);
    setIsPrivate(fields.isPrivate);
    setAssigneeIds((prev) =>
      !fields.isPrivate && prev.length > 1 && prev[0] === fields.assigneeId
        ? prev
        : [fields.assigneeId]
    );
    setIsSomeday(fields.isSomeday);
    setScheduledDate(fields.scheduledDate ?? '');
    setScheduledTime(fields.scheduledTime ?? '');
    setDurationMinutes(fields.durationMinutes);
    setComplexity(fields.complexity);
    setPriority(fields.priority);
    setBandwidthOverride(fields.bandwidthOverridePct);
    setTagIds(fields.tagIds);
    setSubtasks(fields.subtasks);
    setAttachments(fields.attachments);
    setReminders(fields.reminders);
    setHasRecurrence(Boolean(fields.recurrence));
    if (fields.recurrence) {
      setRecMode(fields.recurrence.mode);
      setRecInterval(fields.recurrence.interval);
      setRecUnit(fields.recurrence.unit);
      setRecWeekdays(fields.recurrence.weekdays ?? [1, 3, 5]);
      setRecEndDate(fields.recurrence.endDate ?? '');
    }
  };

  // D6: keep subtask edits strictly in local draft state until Save so Cancel cleanly
  // reverts and recurring series edits always honor the `this / following / all` scope prompt.
  const updateDraftSubtasks = (nextSubtasks: Subtask[]) => {
    setSubtasks(nextSubtasks);
  };

  useEffect(() => {
    if (!existingTask || !liveTask || !baseFieldsRef.current) return;
    if (liveTask.updatedAt === lastSyncedUpdatedAtRef.current) return;

    const remoteFields = extractTaskEditableFields(liveTask);
    // D5: content-based remote change detection (replaces `updatedByUid === me` echo-skip)
    // so edits from the same user on another device or server sync are never silently clobbered,
    // while server-managed reminder `sent` transitions and identical echoes advance silently.
    if (!hasRemoteTaskContentChange(baseFieldsRef.current, remoteFields)) {
      baseFieldsRef.current = remoteFields;
      setReminders((prev) => preserveRemoteSentFlags(prev, remoteFields.reminders));
      if (initialTaskSnapshotRef.current) {
        initialTaskSnapshotRef.current = {
          ...initialTaskSnapshotRef.current,
          reminders: remoteFields.reminders,
        };
      }
      lastSyncedUpdatedAtRef.current = liveTask.updatedAt;
      return;
    }

    const mergeResult = mergeTask3Way(baseFieldsRef.current, localFieldsRef.current, remoteFields);
    const editorName =
      liveTask.updatedByUid === currentUser.uid
        ? 'Your other device'
        : liveTask.updatedByUid === 'system'
          ? 'System sync'
          : allMembers.find((m) => m.uid === liveTask.updatedByUid)?.displayName || 'Teammate';

    if (mergeResult.autoMergedFields.length > 0) {
      applyTaskFieldsToState(mergeResult.merged);
      if (initialTaskSnapshotRef.current) {
        const nextSnap: Partial<Task> = { ...initialTaskSnapshotRef.current };
        for (const field of mergeResult.autoMergedFields) {
          (nextSnap as Record<string, unknown>)[field] = (
            mergeResult.merged as unknown as Record<string, unknown>
          )[field];
        }
        initialTaskSnapshotRef.current = nextSnap;
      }
    }

    if (mergeResult.remotelyChangedItemIds.length > 0) {
      setHighlightedSubtaskIds(mergeResult.remotelyChangedItemIds);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null;
        setHighlightedSubtaskIds([]);
      }, 2200);
    }

    setLastRemoteSyncLabel(`Updated by ${editorName}`);
    if (syncLabelTimerRef.current !== null) window.clearTimeout(syncLabelTimerRef.current);
    syncLabelTimerRef.current = window.setTimeout(() => {
      syncLabelTimerRef.current = null;
      setLastRemoteSyncLabel(null);
    }, 4000);

    if (mergeResult.conflicts.length > 0) {
      setPendingConflict({
        editorName,
        mergeResult,
        remoteTask: liveTask,
        isPreSavePrompt: false,
      });
    } else {
      baseFieldsRef.current = remoteFields;
      lastSyncedUpdatedAtRef.current = liveTask.updatedAt;
      setPendingConflict(null);
    }
  }, [existingTask, liveTask, currentUser.uid, allMembers]);

  const addSubtask = () => {
    if (!newSubtaskTitle.trim()) return;
    updateDraftSubtasks([
      ...subtasks,
      { id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, title: newSubtaskTitle.trim(), done: false },
    ]);
    setNewSubtaskTitle('');
  };

  const addReminder = () => {
    if (!remDateTime) return;
    // Convert browser local datetime-local string to true UTC ISO so Cloud Functions fire in the exact right timezone
    const parsed = new Date(remDateTime);
    const utcIso = Number.isNaN(parsed.getTime()) ? remDateTime : parsed.toISOString();
    setReminders((prev) => [
      ...prev,
      {
        id: `rem-${Date.now()}`,
        triggerAt: utcIso,
        targetUid: isPrivate ? currentUser.uid : remTargetUid,
        sent: false,
        note: remNote.trim() || undefined,
      },
    ]);
    setRemNote('');
  };

  const attachImageFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;
    setUploadingCount((c) => c + 1);
    try {
      const added: NoteAttachment[] = [];
      for (const file of imageFiles) {
        const uploaded = await uploadNoteImage(file, household.id, currentUser.uid);
        if (uploaded.storagePath) {
          setUnsavedUploads((prev) => [...prev, uploaded.storagePath!]);
        }
        added.push({
          id: `tatt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: file.name || 'pasted-image.jpg',
          dataUrl: uploaded.dataUrl,
          storagePath: uploaded.storagePath,
          mimeType: 'image/jpeg',
          addedAt: new Date().toISOString(),
        });
      }
      setAttachments((prev) => [...prev, ...added]);
    } catch {
      pushToast('Could not attach image');
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleImageInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    await attachImageFiles(files);
    e.target.value = '';
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (pastedFiles.length > 0) {
      e.preventDefault();
      await attachImageFiles(pastedFiles);
      pushToast(pastedFiles.length === 1 ? 'Pasted image attached to task' : `Pasted ${pastedFiles.length} images`);
    }
  };

  const handleQuickTagCreate = () => {
    if (!newTagName.trim()) return;
    const created = createTag(newTagName.trim(), newTagColor);
    touchedDefaultsRef.current.tags = true;
    setTagIds((prev) => [...prev, created.id]);
    setNewTagName('');
    setTagPopupOpen(false);
  };

  const initialTaskSnapshotRef = useRef<Partial<Task> | null>(
    existingTask
      ? {
          title: existingTask.title,
          notes: existingTask.notes,
          attachments: existingTask.attachments || [],
          listId: existingTask.listId,
          isPrivate: existingTask.isPrivate,
          assigneeId: existingTask.assigneeId,
          sharedAssigneeIds: existingTask.sharedAssigneeIds,
          scheduledDate: existingTask.isSomeday ? null : existingTask.scheduledDate,
          scheduledTime: existingTask.isSomeday ? null : existingTask.scheduledTime,
          isSomeday: Boolean(existingTask.isSomeday),
          durationMinutes: existingTask.durationMinutes,
          complexity: existingTask.complexity,
          priority: getTaskPriority(existingTask),
          bandwidthOverridePct: existingTask.bandwidthOverridePct,
          tagIds: existingTask.tagIds,
          subtasks: existingTask.subtasks,
          recurrence: existingTask.recurrence,
          reminders: existingTask.reminders,
        }
      : null
  );

  const commitSave = (
    payload: {
      basePayload: Partial<Task> & { title: string };
      effectiveAssignees: string[];
      sharedMeta: string[] | undefined;
    },
    scope?: RecurrenceEditScope
  ) => {
    const { basePayload, effectiveAssignees, sharedMeta } = payload;

    if (existingTask) {
      const deltaPatch: Partial<Task> = initialTaskSnapshotRef.current
        ? (buildChangedFieldsPatch(initialTaskSnapshotRef.current, basePayload) as Partial<Task>)
        : basePayload;
      if (initialTaskSnapshotRef.current?.sharedAssigneeIds && !basePayload.sharedAssigneeIds) {
        deltaPatch.sharedAssigneeIds = undefined;
      }
      const wasDeclinedForMe =
        existingTask.assignmentStatus === 'declined' &&
        existingTask.assigneeId === currentUser.uid;
      if (wasDeclinedForMe && effectiveAssignees[0] === currentUser.uid) {
        deltaPatch.assignmentStatus = 'accepted';
        deltaPatch.declinedByUid = null;
        deltaPatch.declineReason = null;
      }
      if (Object.keys(deltaPatch).length > 0 || scope) {
        updateTask(existingTask.id, deltaPatch, scope);
      }
      for (const extraUid of effectiveAssignees.slice(1)) {
        if (extraUid !== existingTask.assigneeId) {
          createTask({
            ...basePayload,
            isPrivate: false,
            assigneeId: extraUid,
            sharedAssigneeIds: sharedMeta,
          });
        }
      }
    } else {
      for (const targetUid of effectiveAssignees) {
        createTask({
          ...basePayload,
          assigneeId: targetUid,
          sharedAssigneeIds: sharedMeta,
        });
      }
    }
    const finalCommittedAttachments = basePayload.attachments ?? [];
    const pathsToDelete = computeStoragePathsToDeleteOnCommit({
      initialAttachments: initialAttachmentsRef.current,
      baseAttachments: baseFieldsRef.current?.attachments,
      unsavedUploads,
      finalCommittedAttachments,
      otherTasks: tasks.filter((t) => t.id !== existingTask?.id),
      otherNotes: allNotes,
    });
    pathsToDelete.forEach((p) => {
      void deleteNoteImageFromStorage(p);
    });
    onClose();
  };

  const handleResolveConflict = (strategy: ConflictResolutionStrategy) => {
    if (!pendingConflict) return;
    const latestRemoteTask = liveTask || pendingConflict.remoteTask;
    const remoteFields = extractTaskEditableFields(latestRemoteTask);
    const freshMerge = mergeTask3Way(
      baseFieldsRef.current || remoteFields,
      localFieldsRef.current,
      remoteFields
    );
    const resolved = resolveConflicts(freshMerge, strategy, pendingConflict.editorName);
    baseFieldsRef.current = remoteFields;
    initialTaskSnapshotRef.current = {
      ...initialTaskSnapshotRef.current,
      ...remoteFields,
    };
    lastSyncedUpdatedAtRef.current = latestRemoteTask.updatedAt;
    applyTaskFieldsToState(resolved);
    const wasPreSave = pendingConflict.isPreSavePrompt;
    setPendingConflict(null);
    if (wasPreSave) {
      const effectiveAssignees = resolved.isPrivate
        ? [currentUser.uid]
        : assigneeIds.length > 1 && assigneeIds[0] === resolved.assigneeId
        ? assigneeIds
        : [resolved.assigneeId];
      const sharedMeta = effectiveAssignees.length > 1 ? effectiveAssignees : undefined;
      const payload = {
        basePayload: {
          ...resolved,
          title: resolved.title.trim() || 'Untitled Task',
          sharedAssigneeIds: sharedMeta,
        },
        effectiveAssignees,
        sharedMeta,
      };
      if (isExistingRepeatingTask) {
        setPendingEditData(payload);
        setScopePromptMode('edit');
        return;
      }
      commitSave(payload);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadingImage || !title.trim()) return;

    const effectiveAssignees = isPrivate
      ? [currentUser.uid]
      : assigneeIds.length > 0
      ? assigneeIds
      : [currentUser.uid];
    const sharedMeta = effectiveAssignees.length > 1 ? effectiveAssignees : undefined;

    const basePayload: Partial<Task> & { title: string } = {
      title: title.trim(),
      notes,
      attachments,
      listId,
      isPrivate,
      assigneeId: effectiveAssignees[0],
      sharedAssigneeIds: sharedMeta,
      scheduledDate: isSomeday ? null : scheduledDate || null,
      scheduledTime: isSomeday ? null : scheduledTime || null,
      isSomeday,
      durationMinutes,
      complexity,
      priority,
      bandwidthOverridePct: bandwidthOverride,
      tagIds,
      subtasks,
      recurrence: builtRecurrence,
      reminders,
    };

    if (existingTask && pendingConflict) {
      const freshMerge = mergeTask3Way(
        baseFieldsRef.current || extractTaskEditableFields(existingTask),
        localFieldsRef.current,
        extractTaskEditableFields(liveTask || pendingConflict.remoteTask)
      );
      if (freshMerge.conflicts.length > 0) {
        setPendingConflict({
          ...pendingConflict,
          mergeResult: freshMerge,
          remoteTask: liveTask || pendingConflict.remoteTask,
          isPreSavePrompt: true,
        });
        return;
      }
      const remoteFields = extractTaskEditableFields(liveTask || pendingConflict.remoteTask);
      initialTaskSnapshotRef.current = {
        ...initialTaskSnapshotRef.current,
        ...remoteFields,
      };
      const mergedPayload = {
        basePayload: {
          ...freshMerge.merged,
          title: freshMerge.merged.title.trim() || 'Untitled Task',
          sharedAssigneeIds: sharedMeta,
        },
        effectiveAssignees,
        sharedMeta,
      };
      if (isExistingRepeatingTask) {
        setPendingEditData(mergedPayload);
        setScopePromptMode('edit');
        return;
      }
      commitSave(mergedPayload);
      return;
    }

    if (
      existingTask &&
      liveTask &&
      baseFieldsRef.current &&
      liveTask.updatedAt !== lastSyncedUpdatedAtRef.current
    ) {
      const remoteFields = extractTaskEditableFields(liveTask);
      if (hasRemoteTaskContentChange(baseFieldsRef.current, remoteFields)) {
        const freshMerge = mergeTask3Way(
          baseFieldsRef.current,
          localFieldsRef.current,
          remoteFields
        );
        if (freshMerge.conflicts.length > 0) {
          const editorName =
            liveTask.updatedByUid === currentUser.uid
              ? 'Your other device'
              : liveTask.updatedByUid === 'system'
                ? 'System sync'
                : allMembers.find((m) => m.uid === liveTask.updatedByUid)?.displayName || 'Teammate';
          setPendingConflict({
            editorName,
            mergeResult: freshMerge,
            remoteTask: liveTask,
            isPreSavePrompt: true,
          });
          return;
        }
        initialTaskSnapshotRef.current = {
          ...initialTaskSnapshotRef.current,
          ...remoteFields,
        };
        const mergedPayload = {
          basePayload: {
            ...freshMerge.merged,
            title: freshMerge.merged.title.trim() || 'Untitled Task',
            sharedAssigneeIds: sharedMeta,
          },
          effectiveAssignees,
          sharedMeta,
        };
        if (isExistingRepeatingTask) {
          setPendingEditData(mergedPayload);
          setScopePromptMode('edit');
          return;
        }
        commitSave(mergedPayload);
        return;
      }
    }

    const payload = { basePayload, effectiveAssignees, sharedMeta };
    if (isExistingRepeatingTask) {
      setPendingEditData(payload);
      setScopePromptMode('edit');
      return;
    }

    commitSave(payload);
  };

  const handleDeleteClick = () => {
    if (!existingTask) return;
    if (isExistingRepeatingTask) {
      setScopePromptMode('delete');
      return;
    }
    unsavedUploads.forEach((p) => {
      void deleteNoteImageFromStorage(p);
    });
    deleteTask(existingTask.id);
    onClose();
  };

  const handleScopeSelect = (scope: RecurrenceEditScope) => {
    const mode = scopePromptMode;
    setScopePromptMode(null);

    if (mode === 'delete' && existingTask) {
      unsavedUploads.forEach((p) => {
        void deleteNoteImageFromStorage(p);
      });
      deleteTask(existingTask.id, scope);
      onClose();
      return;
    }

    if (mode === 'edit' && pendingEditData) {
      const payload = pendingEditData;
      setPendingEditData(null);
      commitSave(payload, scope);
    }
  };

  const buildTaskSignature = (src: {
    title?: string;
    notes?: string;
    listId?: string;
    isPrivate?: boolean;
    assigneeIds?: string[];
    isSomeday?: boolean;
    scheduledDate?: string | null;
    scheduledTime?: string | null;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    priority?: TaskPriority;
    bandwidthOverride?: number | null;
    tagIds?: string[];
    subtasks?: Subtask[];
    attachments?: NoteAttachment[];
    reminders?: TaskReminder[];
    recurrence?: RecurrenceRule | null;
  }) =>
    JSON.stringify({
      title: (src.title || '').trim(),
      notes: src.notes || '',
      listId: src.listId || '',
      isPrivate: Boolean(src.isPrivate),
      assigneeIds: src.assigneeIds || [],
      isSomeday: Boolean(src.isSomeday),
      scheduledDate: src.scheduledDate || '',
      scheduledTime: src.scheduledTime || '',
      durationMinutes: src.durationMinutes ?? null,
      complexity: src.complexity ?? null,
      priority: src.priority ?? 'none',
      bandwidthOverride: src.bandwidthOverride ?? null,
      tagIds: src.tagIds || [],
      subtasks: src.subtasks || [],
      attachments: (src.attachments || []).map((a) => a.id),
      reminders: src.reminders || [],
      recurrence: src.recurrence ?? null,
    });

  const currentSignature = buildTaskSignature({
    title,
    notes,
    listId,
    isPrivate,
    assigneeIds,
    isSomeday,
    scheduledDate,
    scheduledTime,
    durationMinutes,
    complexity,
    priority,
    bandwidthOverride,
    tagIds,
    subtasks,
    attachments,
    reminders,
    recurrence: builtRecurrence,
  });
  const initialSignatureRef = useRef<string | null>(null);
  if (initialSignatureRef.current === null) {
    initialSignatureRef.current = currentSignature;
  }
  const baselineSignature =
    existingTask && initialTaskSnapshotRef.current
      ? buildTaskSignature({
          title: initialTaskSnapshotRef.current.title,
          notes: initialTaskSnapshotRef.current.notes,
          listId: initialTaskSnapshotRef.current.listId,
          isPrivate: initialTaskSnapshotRef.current.isPrivate,
          assigneeIds: initialTaskSnapshotRef.current.assigneeId
            ? [initialTaskSnapshotRef.current.assigneeId]
            : [],
          isSomeday: initialTaskSnapshotRef.current.isSomeday,
          scheduledDate: initialTaskSnapshotRef.current.scheduledDate,
          scheduledTime: initialTaskSnapshotRef.current.scheduledTime,
          durationMinutes: initialTaskSnapshotRef.current.durationMinutes,
          complexity: initialTaskSnapshotRef.current.complexity,
          priority: initialTaskSnapshotRef.current.priority,
          bandwidthOverride: initialTaskSnapshotRef.current.bandwidthOverridePct,
          tagIds: initialTaskSnapshotRef.current.tagIds,
          subtasks: initialTaskSnapshotRef.current.subtasks,
          attachments: initialTaskSnapshotRef.current.attachments,
          reminders: initialTaskSnapshotRef.current.reminders,
          recurrence: initialTaskSnapshotRef.current.recurrence,
        })
      : initialSignatureRef.current;
  const isDirty = currentSignature !== baselineSignature || unsavedUploads.length > 0;

  const handleCancel = () => {
    if (uploadingImage) {
      pushToast('Please wait for image upload to finish');
      return;
    }
    if (isDirty && !window.confirm('Discard unsaved task changes?')) {
      return;
    }
    unsavedUploads.forEach((p) => {
      void deleteNoteImageFromStorage(p);
    });
    onClose();
  };

  const handleShareTask = async () => {
    const chosenList = visibleLists.find((l) => l.id === listId);
    const payload = formatTaskForShare({
      title,
      notes,
      listName: chosenList?.name,
      scheduledDate: isSomeday ? null : scheduledDate || null,
      scheduledTime: isSomeday ? null : scheduledTime || null,
      subtasks,
    });
    const result = await shareTextOut(payload);
    if (result === 'clipboard') {
      pushToast('Task details copied to clipboard');
    } else if (result === 'failed') {
      pushToast('Nothing to share yet');
    }
  };

  const createdLabel = existingTask ? formatCreatedDateTime(existingTask.createdAt) : '';

  return (
    <ModalDialog
      as="form"
      onClose={handleCancel}
      ariaLabel={existingTask ? 'Edit Task' : 'New Task'}
      onSubmit={handleSave}
      onPaste={handlePaste}
    >
      <div className="dialog-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 18 }}>{existingTask ? 'Edit Task' : 'New Task'}</h2>
          <LiveSyncBadge isShared={isSharedLive} lastRemoteSyncLabel={lastRemoteSyncLabel} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleShareTask()}
            aria-label="Share task"
            title="Share task text to another app"
          >
            <Icon name="share" size={20} />
          </button>
          <button type="button" className="icon-btn" onClick={handleCancel} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
      </div>

        <div className="dialog-body task-editor-body">
          {pendingConflict && (
            <RealtimeConflictBanner
              editorName={pendingConflict.editorName}
              conflicts={pendingConflict.mergeResult.conflicts}
              isPreSavePrompt={pendingConflict.isPreSavePrompt}
              onResolve={handleResolveConflict}
              onDismissPreSave={() =>
                setPendingConflict((prev) => (prev ? { ...prev, isPreSavePrompt: false } : null))
              }
            />
          )}
          {/* SECTION 1: Title, Notes & Images */}
          <div className="editor-section">
            <div className="editor-section-header">
              <div className="editor-section-title">
                <SectionBadge kind="details" />
                Task Details
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">Task Title</label>
              <input
                ref={titleInputRef}
                type="text"
                className="m3-input"
                placeholder="What needs to get done?"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus={shouldAutoFocusTitle}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label">Notes</label>
              <textarea
                className="m3-textarea"
                rows={4}
                style={{ minHeight: 96, resize: 'vertical' }}
                placeholder="Add details, links, or paste an image (Ctrl+V)…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {/* Compact Image Attachment Row */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--md-on-surface-variant)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="image" size={16} style={{ color: 'var(--md-primary)' }} />
                  Images{attachments.length > 0 ? ` (${attachments.length})` : ''}
                </div>
                <label className="btn btn-outlined btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                  <Icon name="add_photo_alternate" size={15} />
                  {uploadingImage ? 'Processing…' : 'Attach Image'}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleImageInput}
                    style={{ display: 'none' }}
                    disabled={uploadingImage}
                  />
                </label>
              </div>
              {attachments.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      style={{
                        position: 'relative',
                        width: 78,
                        height: 78,
                        borderRadius: 10,
                        overflow: 'hidden',
                        border: '1px solid var(--md-outline-variant)',
                      }}
                    >
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        onClick={() => setLightboxSrc(att.dataUrl)}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id));
                        }}
                        title="Remove image"
                        style={{
                          position: 'absolute',
                          top: 3,
                          right: 3,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          border: 'none',
                          background: 'rgba(0,0,0,0.65)',
                          color: '#fff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                        }}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {lightboxSrc && (
            <ImageLightbox
              src={lightboxSrc}
              alt="Attachment preview"
              onClose={() => setLightboxSrc(null)}
            />
          )}

          {/* Gmail source banner if present */}
          {existingTask?.gmailSource && (
            <div className="m3-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--md-error)' }}>Linked Gmail Thread</div>
                <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {existingTask.gmailSource.subject}
                </div>
              </div>
              <a
                href={existingTask.gmailSource.permalink}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  openExternalUrl(existingTask.gmailSource!.permalink);
                }}
                className="btn btn-outlined btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <Icon name="open_in_new" size={14} />
                Open Email
              </a>
            </div>
          )}

          {/* SECTION 2: Bandwidth & Effort (above Schedule) */}
          <div className="editor-section">
            <div className="editor-section-header">
              <div>
                <div className="editor-section-title">
                  <SectionBadge kind="bandwidth" />
                  {metric.singular} Estimate
                </div>
                <div className="editor-section-subtitle">
                  Auto-calculated from Time × Complexity
                </div>
              </div>
              <span className="bw-pill" style={{ fontSize: 15, padding: '6px 14px' }}>
                {effectivePct}%
              </span>
            </div>

            {/* Duration */}
            <div className="field-group">
              <label className="field-label">Estimated Time</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className={`chip ${durationMinutes === 5 && complexity === 'low' ? 'selected' : ''}`}
                  onClick={() => {
                    touchedDefaultsRef.current.complexity = true;
                    if (durationMinutes === 5 && complexity === 'low') {
                      setDurationMinutes(null);
                      setComplexity(null);
                    } else {
                      setDurationMinutes(5);
                      setComplexity('low');
                      setBandwidthOverride(null);
                    }
                  }}
                  title="Quick 5-minute low-effort task (e.g. phone call)"
                >
                  <Icon name="bolt" size={14} />
                  Quick (5m · Low)
                </button>
                {DURATION_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip ${durationMinutes === m ? 'selected' : ''}`}
                    onClick={() => setDurationMinutes(durationMinutes === m ? null : m)}
                  >
                    {m >= 60 ? `${m / 60}h` : `${m}m`}
                  </button>
                ))}
                <input
                  type="number"
                  min={5}
                  max={720}
                  step={5}
                  placeholder="Custom min"
                  value={durationMinutes ?? ''}
                  onChange={(e) => setDurationMinutes(e.target.value ? Number(e.target.value) : null)}
                  className="m3-input"
                  style={{ width: 112, padding: '5px 10px', fontSize: 12.5 }}
                />
              </div>
            </div>

            {/* Complexity */}
            <div className="field-group">
              <label className="field-label">Complexity / Energy Load</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {COMPLEXITY_LIST.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={`chip ${complexity === lvl ? 'selected' : ''}`}
                    style={{ justifyContent: 'center', padding: '7px 10px', flex: '1 1 auto' }}
                    onClick={() => {
                    touchedDefaultsRef.current.complexity = true;
                    setComplexity(complexity === lvl ? null : lvl);
                  }}
                    title={COMPLEXITY_META[lvl].description}
                  >
                    <Icon name={COMPLEXITY_META[lvl].icon} size={15} />
                    {COMPLEXITY_META[lvl].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="editor-divider" />

            {/* Manual Override Slider */}
            <div className="field-group">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label className="field-label">
                  Adjust {metric.singular} % {bandwidthOverride !== null ? '(Custom override)' : `(Auto: ${autoPct}%)`}
                </label>
                {bandwidthOverride !== null && (
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    style={{ padding: '2px 8px' }}
                    onClick={() => setBandwidthOverride(null)}
                  >
                    Reset to Auto ({autoPct}%)
                  </button>
                )}
              </div>
              <input
                type="range"
                min={1}
                max={100}
                value={effectivePct}
                onChange={(e) => setBandwidthOverride(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--md-primary)' }}
              />
            </div>
          </div>

          {/* SECTION 3: Schedule, Repeat & Push Reminders */}
          <div className="editor-section">
            <div className="editor-section-header">
              <div>
                <div className="editor-section-title">
                  <SectionBadge kind="schedule" />
                  Schedule, Repeat &amp; Reminders
                </div>
                <div className="editor-section-subtitle">
                  Pick a date, set repeat rules, or schedule push reminders
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`chip ${!isSomeday && scheduledDate === getTodayString() ? 'selected' : ''}`}
                onClick={() => {
                  touchedDefaultsRef.current.schedule = true;
                  const nextDate = getTodayString();
                  setIsSomeday(false);
                  setScheduledDate(nextDate);
                  if (reminders.length === 0) {
                    const timeSuffix = remDateTime.includes('T') ? remDateTime.slice(10) : 'T09:00';
                    setRemDateTime(`${nextDate}${timeSuffix}`);
                  }
                }}
              >
                <Icon name="today" size={14} />
                Today
              </button>
              <button
                type="button"
                className={`chip ${!isSomeday && scheduledDate === getTomorrowString() ? 'selected' : ''}`}
                onClick={() => {
                  touchedDefaultsRef.current.schedule = true;
                  const nextDate = getTomorrowString();
                  setIsSomeday(false);
                  setScheduledDate(nextDate);
                  if (reminders.length === 0) {
                    const timeSuffix = remDateTime.includes('T') ? remDateTime.slice(10) : 'T09:00';
                    setRemDateTime(`${nextDate}${timeSuffix}`);
                  }
                }}
              >
                <Icon name="event" size={14} />
                Tomorrow
              </button>
              <button
                type="button"
                className={`chip ${!isSomeday && !scheduledDate ? 'selected' : ''}`}
                onClick={() => {
                  touchedDefaultsRef.current.schedule = true;
                  setIsSomeday(false);
                  setScheduledDate('');
                  setScheduledTime('');
                }}
              >
                <Icon name="event_busy" size={14} />
                No Date
              </button>
              <button
                type="button"
                className={`chip ${isSomeday ? 'selected' : ''}`}
                onClick={() => {
                  touchedDefaultsRef.current.schedule = true;
                  const next = !isSomeday;
                  setIsSomeday(next);
                  if (next) {
                    setScheduledDate('');
                    setScheduledTime('');
                  }
                }}
                title="Park this task in Someday (excluded from Today, Overdue, and daily Bandwidth)"
              >
                <Icon name="cloud_queue" size={14} />
                Someday
              </button>
            </div>

            <div className="grid-2" style={{ gap: 14 }}>
              <div className="field-group">
                <label className="field-label">Scheduled Date</label>
                <input
                  type="date"
                  className="m3-input"
                  value={scheduledDate}
                  onChange={(e) => {
                    touchedDefaultsRef.current.schedule = true;
                    const nextDate = e.target.value;
                    setScheduledDate(nextDate);
                    if (nextDate) {
                      setIsSomeday(false);
                      if (reminders.length === 0) {
                        const timeSuffix = remDateTime.includes('T') ? remDateTime.slice(10) : 'T09:00';
                        setRemDateTime(`${nextDate}${timeSuffix}`);
                      }
                    }
                  }}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Start Time (syncs to Calendar)</label>
                <input
                  type="time"
                  className="m3-input"
                  value={scheduledTime}
                  disabled={isSomeday}
                  onChange={(e) => {
                    touchedDefaultsRef.current.schedule = true;
                    setScheduledTime(e.target.value);
                  }}
                />
              </div>
            </div>

            <div className="editor-divider" />

            {/* Repeat / Recurrence */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <SectionBadge kind="recurrence" />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>Repeat / Recurrence</div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                      {builtRecurrence ? formatRecurrenceSummary(builtRecurrence) : 'One-time task'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Repeat / Recurrence"
                  aria-checked={hasRecurrence}
                  className={`m3-switch ${hasRecurrence ? 'on' : ''}`}
                  onClick={() => setHasRecurrence((v) => !v)}
                >
                  <span className="m3-switch-thumb" />
                </button>
              </div>

              {hasRecurrence && (
                <>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`chip ${recMode === 'fixed' ? 'selected' : ''}`}
                      onClick={() => setRecMode('fixed')}
                    >
                      Fixed Calendar Schedule
                    </button>
                    <button
                      type="button"
                      className={`chip ${recMode === 'after_completion' ? 'selected' : ''}`}
                      onClick={() => setRecMode('after_completion')}
                    >
                      After Completion
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13 }}>Every</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={recInterval}
                      onChange={(e) => setRecInterval(Math.max(1, Number(e.target.value) || 1))}
                      className="m3-input"
                      style={{ width: 72, padding: '6px 10px' }}
                    />
                    <select
                      className="m3-select"
                      value={recUnit}
                      onChange={(e) => setRecUnit(e.target.value as RecurrenceUnit)}
                      style={{ width: 130, padding: '6px 10px' }}
                    >
                      <option value="days">days</option>
                      <option value="weeks">weeks</option>
                      <option value="months">months</option>
                      <option value="years">years</option>
                    </select>
                  </div>

                  {recMode === 'fixed' && recUnit === 'weeks' && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {WEEKDAY_BUTTONS.map((day) => {
                        const active = (recWeekdays ?? []).includes(day.idx);
                        return (
                          <button
                            key={day.idx}
                            type="button"
                            onClick={() => toggleWeekday(day.idx)}
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: '50%',
                              border: active ? 'none' : '1px solid var(--md-outline-variant)',
                              background: active ? 'var(--md-primary)' : 'var(--md-surface)',
                              color: active ? 'var(--md-on-primary)' : 'var(--md-on-surface)',
                              fontWeight: 700,
                              fontSize: 12,
                            }}
                          >
                            {day.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="field-group">
                    <label className="field-label">End Date (optional)</label>
                    <input
                      type="date"
                      className="m3-input"
                      value={recEndDate}
                      onChange={(e) => setRecEndDate(e.target.value)}
                      style={{ maxWidth: 200 }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="editor-divider" />

            {/* Grouped Push Reminders */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="editor-section-header" style={{ marginBottom: 0 }}>
                <div className="editor-section-title" style={{ fontSize: 13.5 }}>
                  <Icon name="notifications_active" size={16} style={{ color: 'var(--md-primary)' }} />
                  Scheduled Push Reminders
                </div>
                {reminders.length > 0 && <span className="meta-badge">{reminders.length}</span>}
              </div>
              {reminders.map((r) => {
                const target = allMembers.find((m) => m.uid === r.targetUid);
                return (
                  <div
                    key={r.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 10,
                      background: 'var(--md-surface-container)',
                      fontSize: 12.5,
                    }}
                  >
                    <span>
                      Notify <strong>{target?.displayName || 'Member'}</strong> at{' '}
                      {formatDateTimeShort(r.triggerAt)}
                      {r.note ? ` — "${r.note}"` : ''}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      aria-label="Remove reminder"
                      onClick={() => setReminders((prev) => prev.filter((item) => item.id !== r.id))}
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                );
              })}
              <div className="grid-2" style={{ gap: 12 }}>
                <input
                  type="datetime-local"
                  className="m3-input"
                  value={remDateTime}
                  onChange={(e) => setRemDateTime(e.target.value)}
                />
                <select
                  className="m3-select"
                  value={isPrivate ? currentUser.uid : remTargetUid}
                  disabled={isPrivate}
                  onChange={(e) => setRemTargetUid(e.target.value)}
                >
                  {allMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      Notify {m.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="m3-input"
                  placeholder="Optional reminder note (e.g., Pharmacy closes at 6!)"
                  value={remNote}
                  onChange={(e) => setRemNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addReminder();
                    }
                  }}
                />
                <button type="button" className="btn btn-tonal" onClick={addReminder}>
                  Add Reminder
                </button>
              </div>
            </div>
          </div>

          {/* SECTION 4: Organization (List, Priority, Assignee, Tags, Privacy) */}
          <div className="editor-section">
            <div className="editor-section-header">
              <div className="editor-section-title">
                <SectionBadge kind="organization" />
                Organization &amp; Assignment
              </div>
            </div>

            <div className="grid-2" style={{ gap: 14 }}>
              <div className="field-group">
                <label
                  className="field-label"
                  style={{ fontWeight: 700, color: 'var(--md-on-surface)' }}
                >
                  List
                </label>
                <select
                  className="m3-select"
                  style={{ fontWeight: 600 }}
                  value={listId}
                  onChange={(e) => {
                    const nextListId = e.target.value;
                    setListId(nextListId);
                    const chosen = visibleLists.find((l) => l.id === nextListId);
                    if (chosen?.isPrivate) setIsPrivate(true);
                    if (!existingTask && chosen) {
                      const nextDefaults = resolveListDefaults(chosen, {
                        todayStr: getTodayString(),
                        tomorrowStr: getTomorrowString(),
                        currentUserUid: currentUser.uid,
                        validMemberUids: allMembers.map((m) => m.uid),
                        validTagIds: tags.map((t) => t.id),
                      });
                      if (!touchedDefaultsRef.current.complexity) {
                        setComplexity(
                          nextDefaults.hasComplexityDefault ? nextDefaults.complexity : null
                        );
                      }
                      if (!touchedDefaultsRef.current.schedule) {
                        const nextDate = nextDefaults.hasScheduleDefault
                          ? nextDefaults.isSomeday
                            ? ''
                            : nextDefaults.scheduledDate
                          : getTodayString();
                        setIsSomeday(nextDefaults.hasScheduleDefault && nextDefaults.isSomeday);
                        setScheduledDate(nextDate);
                        if (!nextDate) {
                          setScheduledTime('');
                        }
                        if (reminders.length === 0 && nextDate) {
                          const timeSuffix = remDateTime.includes('T')
                            ? remDateTime.slice(10)
                            : 'T09:00';
                          setRemDateTime(`${nextDate}${timeSuffix}`);
                        }
                      }
                      if (!touchedDefaultsRef.current.assignee) {
                        const nextAssignee =
                          nextDefaults.hasAssigneeDefault && nextDefaults.assigneeId
                            ? nextDefaults.assigneeId
                            : currentUser.uid;
                        setAssigneeIds([nextAssignee]);
                        setRemTargetUid(nextAssignee);
                      }
                      if (!touchedDefaultsRef.current.tags) {
                        setTagIds(nextDefaults.hasTagsDefault ? nextDefaults.tagIds : []);
                      }
                    }
                  }}
                >
                  {visibleLists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} {l.isPrivate ? '(Private)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label className="field-label">Priority</label>
                <select
                  className="m3-select"
                  aria-label="Priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  style={
                    priority !== 'none'
                      ? { color: PRIORITY_META[priority].color, fontWeight: 600 }
                      : undefined
                  }
                >
                  {PRIORITY_ORDER.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {PRIORITY_META[lvl].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field-group">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <label className="field-label" style={{ marginBottom: 0 }}>
                  Assigned To
                </label>
                {allMembers.length > 1 && !isPrivate && (
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      color: 'var(--md-on-surface-variant)',
                      cursor: 'pointer',
                      userSelect: 'none',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={assignMultiple}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setAssignMultiple(checked);
                        if (!checked && assigneeIds.length > 1) {
                          setAssigneeIds([assigneeIds[0]]);
                        }
                      }}
                    />
                    Assign to multiple
                  </label>
                )}
              </div>
              {existingTask?.assignmentStatus === 'declined' &&
                existingTask.assigneeId === currentUser.uid && (
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginBottom: 4 }}>
                  Returned to you after decline — tap a teammate to reassign, or save to keep it yourself.
                </div>
              )}
              <MemberPickerChips
                members={allMembers}
                currentUserUid={currentUser.uid}
                selectedUids={isPrivate ? [currentUser.uid] : assigneeIds}
                disabled={isPrivate}
                multiSelect={assignMultiple && !isPrivate}
                onChange={(next) => {
                  touchedDefaultsRef.current.assignee = true;
                  setAssigneeIds(next);
                  if (next[0]) setRemTargetUid(next[0]);
                }}
              />
              {assignMultiple && !isPrivate && assigneeIds.length > 1 && (
                <div style={{ fontSize: 12, color: 'var(--md-primary)', marginTop: 4 }}>
                  {existingTask
                    ? `Saving will keep this task for the first person and create ${assigneeIds.length - 1} additional ${assigneeIds.length - 1 === 1 ? 'copy' : 'copies'}.`
                    : `Saving will create ${assigneeIds.length} separate copies (one per selected person).`}
                </div>
              )}
            </div>

            {/* Tags with compact + New Tag popup */}
            <div className="field-group" style={{ position: 'relative' }}>
              <label className="field-label">Tags</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {tags.map((tag) => {
                  const selected = tagIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`chip ${selected ? 'selected' : ''}`}
                      style={selected ? { background: `${tag.color}22`, color: tag.color } : undefined}
                      onClick={() => {
                        touchedDefaultsRef.current.tags = true;
                        setTagIds((prev) =>
                          prev.includes(tag.id) ? prev.filter((id) => id !== tag.id) : [...prev, tag.id]
                        );
                      }}
                    >
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: tag.color,
                        }}
                      />
                      {tag.name}
                    </button>
                  );
                })}

                <button
                  type="button"
                  className={`chip ${tagPopupOpen ? 'selected' : ''}`}
                  style={{ borderStyle: 'dashed' }}
                  onClick={() => setTagPopupOpen((v) => !v)}
                >
                  <Icon name="add" size={14} />
                  New tag
                </button>
              </div>

              {tagPopupOpen && (
                <div
                  style={{
                    marginTop: 8,
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'var(--md-surface-container)',
                    border: '1px solid var(--md-outline-variant)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    maxWidth: 420,
                  }}
                >
                  <input
                    type="text"
                    className="m3-input"
                    style={{ flex: 1, minWidth: 130, padding: '6px 10px', fontSize: 13 }}
                    placeholder="Tag name…"
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickTagCreate();
                      }
                    }}
                    autoFocus
                  />
                  <div style={{ display: 'flex', gap: 4 }}>
                    {['#1a73e8', '#137333', '#b06000', '#7b1fa2', '#d93025', '#006a6a'].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setNewTagColor(hex)}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: '50%',
                          background: hex,
                          border:
                            newTagColor === hex
                              ? '2px solid var(--md-on-surface)'
                              : '1px solid transparent',
                        }}
                      />
                    ))}
                  </div>
                  <button type="button" className="btn btn-filled btn-sm" onClick={handleQuickTagCreate}>
                    Add
                  </button>
                </div>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--md-surface-container)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="lock" size={18} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Keep task private</div>
                  <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                    Hidden from other workspace members
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Keep task private"
                aria-checked={isPrivate}
                className={`m3-switch ${isPrivate ? 'on' : ''}`}
                onClick={() => setIsPrivate((v) => !v)}
              >
                <span className="m3-switch-thumb" />
              </button>
            </div>
          </div>

          {/* SECTION 5: Subtasks */}
          <div className="editor-section">
            <div className="editor-section-header">
              <div className="editor-section-title">
                <SectionBadge kind="subtasks" />
                Subtasks
              </div>
              <span className="meta-badge">
                {subtasks.filter((s) => s.done).length}/{subtasks.length}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {subtasks.map((st) => {
                const isRemotelyUpdated = highlightedSubtaskIds.includes(st.id);
                return (
                  <div
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '2px 4px',
                      borderRadius: 8,
                      background: isRemotelyUpdated ? 'rgba(22, 163, 74, 0.14)' : 'transparent',
                      transition: 'background 0.4s ease',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={st.done}
                      onChange={() =>
                        updateDraftSubtasks(
                          subtasks.map((item) => (item.id === st.id ? { ...item, done: !item.done } : item))
                        )
                      }
                    />
                    <span style={{ flex: 1, textDecoration: st.done ? 'line-through' : 'none' }}>
                      {st.title}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 28, height: 28 }}
                      aria-label={`Remove subtask ${st.title}`}
                      onClick={() => updateDraftSubtasks(subtasks.filter((item) => item.id !== st.id))}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                );
              })}
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="m3-input"
                  placeholder="Add a subtask step…"
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addSubtask();
                    }
                  }}
                />
                <button type="button" className="btn btn-tonal" onClick={addSubtask}>
                  Add
                </button>
              </div>
            </div>
          </div>

          {createdLabel && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11.5,
                color: 'var(--md-on-surface-variant)',
                paddingTop: 4,
              }}
            >
              <Icon name="schedule" size={14} />
              <span>Created {createdLabel}</span>
            </div>
          )}
        </div>

        <div className="dialog-footer">
          <div>
            {existingTask && (
              <button
                type="button"
                className="btn btn-danger-text"
                onClick={handleDeleteClick}
                disabled={uploadingImage}
              >
                <Icon name="delete" size={18} />
                Delete
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-text"
              onClick={handleCancel}
              disabled={uploadingImage}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-filled" disabled={uploadingImage}>
              {uploadingImage ? 'Uploading…' : existingTask ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </div>
      {scopePromptMode && existingTask && (
        <RecurringScopeDialog
          mode={scopePromptMode}
          taskTitle={existingTask.title}
          onSelect={handleScopeSelect}
          onCancel={() => {
            setScopePromptMode(null);
            setPendingEditData(null);
          }}
        />
      )}
    </ModalDialog>
  );
};
