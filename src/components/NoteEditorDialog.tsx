import React, { useEffect, useRef, useState } from 'react';
import {
  Note,
  NoteAttachment,
  NoteChecklistItem,
  NoteCustomField,
  NoteFieldType,
} from '../types/models';
import { useAppStore } from '../data/store';
import { buildChangedFieldsPatch } from '../data/storeHelpers';
import { formatPhoneInput } from '../lib/phoneUtils';
import {
  buildChecklistItemsFromText,
  buildCustomField,
  finalizeNoteDraft,
} from '../lib/noteHelpers';
import {
  deleteAttachmentFromStorage,
  formatFileSize,
  getFileIconName,
  getSafeAttachmentHref,
  isImageAttachment,
  openNoteAttachment,
  uploadNoteFile,
  uploadNoteImage,
} from '../lib/storage';
import { computeStoragePathsToDeleteOnCommit } from '../lib/attachmentReconciliation';
import { formatCreatedDateTime } from '../lib/dateUtils';
import { shareTextOut } from '../lib/androidBridge';
import { formatNoteForShare } from '../lib/shareFormat';
import { MemberPickerChips } from './MemberPickerChips';
import { Icon } from './Icon';
import { ImageLightbox, ModalDialog } from './ModalDialog';
import { LiveSyncBadge, RealtimeConflictBanner } from './RealtimeSyncBanner';
import { registerOpenEditor } from '../lib/activeEditorRegistry';
import {
  ConflictResolutionStrategy,
  extractNoteEditableFields,
  getSharedNoteParticipantUids,
  hasRemoteNoteContentChange,
  mergeKeyedItems3Way,
  mergeNote3Way,
  NoteEditableFields,
  resolveConflicts,
  ThreeWayMergeResult,
} from '../lib/realtimeMerge';

export interface NoteEditorPrefill {
  title?: string;
  content?: string;
  attachments?: NoteAttachment[];
  noteListId?: string | null;
}

interface NoteEditorDialogProps {
  existingNote?: Note | null;
  prefill?: NoteEditorPrefill;
  onClose: () => void;
}

const NOTE_TINTS: { label: string; value: string | null }[] = [
  { label: 'Default', value: null },
  { label: 'Blue', value: '#e8f0fe' },
  { label: 'Green', value: '#e6f4ea' },
  { label: 'Lavender', value: '#f3e8fd' },
  { label: 'Amber', value: '#fef7e0' },
  { label: 'Rose', value: '#fce8e6' },
  { label: 'Teal', value: '#e4f7fb' },
];

const FIELD_TYPES: { type: NoteFieldType; label: string; icon: string; placeholder: string }[] = [
  { type: 'phone', label: 'Phone Number', icon: 'call', placeholder: '(555) 123-4567' },
  { type: 'secret', label: 'Masked Code / Secret', icon: 'password', placeholder: 'Gate code, Wi-Fi password…' },
  { type: 'text', label: 'Custom Text', icon: 'short_text', placeholder: 'Value…' },
  { type: 'url', label: 'Website Link', icon: 'link', placeholder: 'https://…' },
  { type: 'email', label: 'Email Address', icon: 'mail', placeholder: 'name@example.com' },
  { type: 'address', label: 'Address (Maps)', icon: 'location_on', placeholder: '123 Main St, City' },
];

export const NoteEditorDialog: React.FC<NoteEditorDialogProps> = ({
  existingNote,
  prefill,
  onClose,
}) => {
  const {
    household,
    currentUser,
    allMembers,
    visibleNoteLists,
    visibleTasks: allTasks,
    visibleNotes: allNotes,
    tags,
    createNote,
    updateNote,
    deleteNote,
    convertNoteToTask,
    pushToast,
  } = useAppStore();

  const rawInitialNoteListId = existingNote?.noteListId ?? prefill?.noteListId ?? null;
  const initialNoteList = visibleNoteLists.find((l) => l.id === rawInitialNoteListId);
  const initialNoteListId = initialNoteList ? initialNoteList.id : null;

  const [title, setTitle] = useState(existingNote?.title ?? prefill?.title ?? '');
  const [content, setContent] = useState(existingNote?.content ?? prefill?.content ?? '');
  const [noteListId, setNoteListId] = useState<string | null>(initialNoteListId);
  const [color, setColor] = useState<string | null>(existingNote?.color ?? null);
  const [pinned, setPinned] = useState(existingNote?.pinned ?? false);
  const [isPrivate, setIsPrivate] = useState(
    existingNote?.isPrivate ?? Boolean(initialNoteList?.isPrivate)
  );
  const [assignedUserIds, setAssignedUserIds] = useState<string[]>(
    existingNote?.assignedUserIds ?? []
  );
  const [tagIds, setTagIds] = useState<string[]>(existingNote?.tagIds ?? []);

  // Checklist
  const [checklist, setChecklist] = useState<NoteChecklistItem[]>(existingNote?.checklist ?? []);
  const [newCheckItem, setNewCheckItem] = useState('');

  // Image Attachments
  const [attachments, setAttachments] = useState<NoteAttachment[]>(
    existingNote?.attachments ?? prefill?.attachments ?? []
  );
  const initialAttachmentsRef = useRef<NoteAttachment[]>(existingNote?.attachments ?? []);
  const [unsavedUploads, setUnsavedUploads] = useState<string[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploading = uploadingCount > 0;
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);

  // Custom Fields
  const [customFields, setCustomFields] = useState<NoteCustomField[]>(
    existingNote?.customFields ?? []
  );
  const [fieldType, setFieldType] = useState<NoteFieldType>('phone');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldValue, setFieldValue] = useState('');
  const [fieldMasked, setFieldMasked] = useState(true);

  // Real-time live sync & conflict resolution state
  const liveNote = existingNote ? allNotes.find((n) => n.id === existingNote.id) : undefined;
  const isSharedLive = Boolean(
    existingNote &&
      getSharedNoteParticipantUids({
        isPrivate,
        ownerId: existingNote.ownerId,
        assignedUserIds,
      }).length >= 2
  );
  const baseFieldsRef = useRef<NoteEditableFields | null>(
    existingNote ? extractNoteEditableFields(existingNote) : null
  );
  const lastSyncedUpdatedAtRef = useRef<string>(existingNote?.updatedAt || '');
  const highlightTimerRef = useRef<number | null>(null);
  const syncLabelTimerRef = useRef<number | null>(null);
  const [lastRemoteSyncLabel, setLastRemoteSyncLabel] = useState<string | null>(null);
  const [highlightedChecklistIds, setHighlightedChecklistIds] = useState<string[]>([]);
  const [pendingConflict, setPendingConflict] = useState<{
    editorName: string;
    mergeResult: ThreeWayMergeResult<NoteEditableFields>;
    remoteNote: Note;
    isPreSavePrompt: boolean;
  } | null>(null);

  const localFieldsRef = useRef<NoteEditableFields>({
    title,
    content,
    noteListId,
    color,
    pinned,
    isPrivate,
    assignedUserIds,
    tagIds,
    checklist,
    attachments,
    customFields,
  });
  localFieldsRef.current = {
    title,
    content,
    noteListId,
    color,
    pinned,
    isPrivate,
    assignedUserIds,
    tagIds,
    checklist,
    attachments,
    customFields,
  };

  useEffect(() => {
    if (!existingNote?.id) return;
    return registerOpenEditor('note', existingNote.id);
  }, [existingNote?.id]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (syncLabelTimerRef.current !== null) window.clearTimeout(syncLabelTimerRef.current);
    };
  }, []);

  const applyEditableFieldsToState = (fields: NoteEditableFields) => {
    setTitle(fields.title);
    setContent(fields.content);
    setNoteListId(fields.noteListId);
    setColor(fields.color);
    setPinned(fields.pinned);
    setIsPrivate(fields.isPrivate);
    setAssignedUserIds(fields.assignedUserIds);
    setTagIds(fields.tagIds);
    setChecklist(fields.checklist);
    setAttachments(fields.attachments);
    setCustomFields(fields.customFields);
  };

  const syncChecklistLive = (nextChecklist: NoteChecklistItem[]) => {
    if (existingNote && isSharedLive && baseFieldsRef.current) {
      const remoteChecklist = liveNote?.checklist ?? baseFieldsRef.current.checklist;
      const merged = mergeKeyedItems3Way<NoteChecklistItem>(
        baseFieldsRef.current.checklist,
        nextChecklist,
        remoteChecklist,
        'text'
      );
      setChecklist(merged.merged);
      baseFieldsRef.current = { ...baseFieldsRef.current, checklist: merged.merged };
      if (initialNoteSnapshotRef.current) {
        initialNoteSnapshotRef.current = {
          ...initialNoteSnapshotRef.current,
          checklist: merged.merged,
        };
      }
      updateNote(existingNote.id, { checklist: merged.merged });
      return;
    }
    setChecklist(nextChecklist);
  };

  useEffect(() => {
    if (!existingNote || !liveNote || !baseFieldsRef.current) return;
    if (liveNote.updatedAt === lastSyncedUpdatedAtRef.current) return;

    const remoteFields = extractNoteEditableFields(liveNote);
    // D5: content-based remote change detection (replaces `updatedByUid === me` echo-skip)
    // so edits from the same user on another device are never silently clobbered.
    if (!hasRemoteNoteContentChange(baseFieldsRef.current, remoteFields)) {
      lastSyncedUpdatedAtRef.current = liveNote.updatedAt;
      return;
    }

    const mergeResult = mergeNote3Way(baseFieldsRef.current, localFieldsRef.current, remoteFields);
    const editorName =
      liveNote.updatedByUid === currentUser.uid
        ? 'Your other device'
        : liveNote.updatedByUid === 'system'
          ? 'System sync'
          : allMembers.find((m) => m.uid === liveNote.updatedByUid)?.displayName || 'Teammate';

    if (mergeResult.autoMergedFields.length > 0) {
      applyEditableFieldsToState(mergeResult.merged);
      if (initialNoteSnapshotRef.current) {
        const nextSnap: Partial<Note> = { ...initialNoteSnapshotRef.current };
        for (const field of mergeResult.autoMergedFields) {
          (nextSnap as Record<string, unknown>)[field] = (
            mergeResult.merged as unknown as Record<string, unknown>
          )[field];
        }
        initialNoteSnapshotRef.current = nextSnap;
      }
    }

    if (mergeResult.remotelyChangedItemIds.length > 0) {
      setHighlightedChecklistIds(mergeResult.remotelyChangedItemIds);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null;
        setHighlightedChecklistIds([]);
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
        remoteNote: liveNote,
        isPreSavePrompt: false,
      });
    } else {
      baseFieldsRef.current = remoteFields;
      lastSyncedUpdatedAtRef.current = liveNote.updatedAt;
      setPendingConflict(null);
    }
  }, [existingNote, liveNote, currentUser.uid, allMembers]);

  const addChecklistItem = () => {
    const items = buildChecklistItemsFromText(newCheckItem);
    if (items.length === 0) return;
    syncChecklistLive([...checklist, ...items]);
    setNewCheckItem('');
    if (items.length > 1) {
      pushToast(`Added ${items.length} checklist items`);
    }
  };

  const handleChecklistPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData?.getData('text/plain') || '';
    if (!/\r?\n/.test(pasted)) return;
    const items = buildChecklistItemsFromText(pasted);
    if (items.length <= 1) return;
    e.preventDefault();
    syncChecklistLive([...checklist, ...items]);
    setNewCheckItem('');
    pushToast(`Added ${items.length} checklist items`);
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
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: file.name || 'pasted-image.jpg',
          dataUrl: uploaded.dataUrl,
          storagePath: uploaded.storagePath,
          mimeType: 'image/jpeg',
          sizeBytes: file.size,
          kind: 'image',
          addedAt: new Date().toISOString(),
        });
      }
      setAttachments((prev) => [...prev, ...added]);
    } catch {
      pushToast('Could not upload one of the selected images');
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  };

  const attachGeneralFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploadingCount((c) => c + 1);
    try {
      const added: NoteAttachment[] = [];
      for (const file of files) {
        try {
          const uploaded = await uploadNoteFile(file, household.id, currentUser.uid);
          if (uploaded.storagePath) {
            setUnsavedUploads((prev) => [...prev, uploaded.storagePath!]);
          }
          added.push({
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            name: file.name || 'attachment',
            dataUrl: uploaded.dataUrl,
            storagePath: uploaded.storagePath,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            kind: uploaded.kind,
            addedAt: new Date().toISOString(),
          });
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : `Could not attach "${file.name}"`
          );
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    await attachImageFiles(files);
    e.target.value = '';
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    await attachGeneralFiles(files);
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
      pushToast(pastedFiles.length === 1 ? 'Pasted image attached' : `Pasted ${pastedFiles.length} images`);
    }
  };

  const addCustomField = () => {
    const built = buildCustomField({
      type: fieldType,
      label: fieldLabel,
      value: fieldValue,
      masked: fieldMasked,
    });
    if (!built) {
      pushToast('Enter a value before adding a field');
      return;
    }
    setCustomFields((prev) => [...prev, built]);
    setFieldLabel('');
    setFieldValue('');
  };

  const initialNoteSnapshotRef = useRef<Partial<Note> | null>(
    existingNote
      ? {
          title: existingNote.title,
          content: existingNote.content,
          noteListId: existingNote.noteListId ?? null,
          color: existingNote.color,
          pinned: existingNote.pinned,
          isPrivate: existingNote.isPrivate,
          assignedUserIds: existingNote.assignedUserIds || [],
          tagIds: existingNote.tagIds,
          checklist: existingNote.checklist,
          attachments: existingNote.attachments || [],
          customFields: existingNote.customFields,
        }
      : null
  );

  const finalizeAndCommitNote = (payload: NoteEditableFields) => {
    const normalizedPayload = {
      ...payload,
      title: payload.title.trim() || 'Untitled Note',
      assignedUserIds: payload.isPrivate ? [currentUser.uid] : payload.assignedUserIds,
    };
    if (existingNote) {
      const deltaPatch = initialNoteSnapshotRef.current
        ? (buildChangedFieldsPatch(initialNoteSnapshotRef.current, normalizedPayload) as Partial<Note>)
        : normalizedPayload;
      if (Object.keys(deltaPatch).length > 0) {
        updateNote(existingNote.id, deltaPatch);
      }
    } else {
      createNote(normalizedPayload);
    }
    const pathsToDelete = computeStoragePathsToDeleteOnCommit({
      initialAttachments: initialAttachmentsRef.current,
      baseAttachments: baseFieldsRef.current?.attachments,
      unsavedUploads,
      finalCommittedAttachments: normalizedPayload.attachments || [],
      otherTasks: allTasks,
      otherNotes: allNotes.filter((n) => n.id !== existingNote?.id),
    });
    pathsToDelete.forEach((p) => {
      void deleteAttachmentFromStorage(p);
    });
    onClose();
  };

  const handleResolveConflict = (strategy: ConflictResolutionStrategy) => {
    if (!pendingConflict) return;
    const latestRemoteNote = liveNote || pendingConflict.remoteNote;
    const remoteFields = extractNoteEditableFields(latestRemoteNote);
    const wasPreSave = pendingConflict.isPreSavePrompt;
    let currentLocalFields: NoteEditableFields = { ...localFieldsRef.current };
    if (wasPreSave) {
      const { checklist: finalChecklist, customFields: finalCustomFields } = finalizeNoteDraft({
        checklist: currentLocalFields.checklist,
        pendingCheckItem: newCheckItem,
        customFields: currentLocalFields.customFields,
        pendingFieldType: fieldType,
        pendingFieldLabel: fieldLabel,
        pendingFieldValue: fieldValue,
        pendingFieldMasked: fieldMasked,
      });
      currentLocalFields = {
        ...currentLocalFields,
        checklist: finalChecklist,
        customFields: finalCustomFields,
      };
    }
    const freshMerge = mergeNote3Way(
      baseFieldsRef.current || remoteFields,
      currentLocalFields,
      remoteFields
    );
    const resolved = resolveConflicts(freshMerge, strategy, pendingConflict.editorName);
    baseFieldsRef.current = remoteFields;
    initialNoteSnapshotRef.current = remoteFields;
    lastSyncedUpdatedAtRef.current = latestRemoteNote.updatedAt;
    applyEditableFieldsToState(resolved);
    setPendingConflict(null);
    if (wasPreSave) {
      finalizeAndCommitNote(resolved);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading) return;
    const { checklist: finalChecklist, customFields: finalCustomFields } = finalizeNoteDraft({
      checklist,
      pendingCheckItem: newCheckItem,
      customFields,
      pendingFieldType: fieldType,
      pendingFieldLabel: fieldLabel,
      pendingFieldValue: fieldValue,
      pendingFieldMasked: fieldMasked,
    });
    if (
      !title.trim() &&
      !content.trim() &&
      finalChecklist.length === 0 &&
      finalCustomFields.length === 0 &&
      attachments.length === 0
    ) {
      return;
    }
    const payload: NoteEditableFields = {
      title: title.trim() || 'Untitled Note',
      content,
      noteListId,
      color,
      pinned,
      isPrivate,
      assignedUserIds: isPrivate ? [currentUser.uid] : assignedUserIds,
      tagIds,
      checklist: finalChecklist,
      attachments,
      customFields: finalCustomFields,
    };

    if (existingNote && pendingConflict) {
      const freshMerge = mergeNote3Way(
        baseFieldsRef.current || extractNoteEditableFields(existingNote),
        payload,
        extractNoteEditableFields(liveNote || pendingConflict.remoteNote)
      );
      if (freshMerge.conflicts.length > 0) {
        setPendingConflict({
          ...pendingConflict,
          mergeResult: freshMerge,
          remoteNote: liveNote || pendingConflict.remoteNote,
          isPreSavePrompt: true,
        });
        return;
      }
      const remoteFields = extractNoteEditableFields(liveNote || pendingConflict.remoteNote);
      initialNoteSnapshotRef.current = remoteFields;
      finalizeAndCommitNote(freshMerge.merged);
      return;
    }

    if (
      existingNote &&
      liveNote &&
      baseFieldsRef.current &&
      liveNote.updatedAt !== lastSyncedUpdatedAtRef.current
    ) {
      const remoteFields = extractNoteEditableFields(liveNote);
      if (hasRemoteNoteContentChange(baseFieldsRef.current, remoteFields)) {
        const freshMerge = mergeNote3Way(baseFieldsRef.current, payload, remoteFields);
        if (freshMerge.conflicts.length > 0) {
          const editorName =
            liveNote.updatedByUid === currentUser.uid
              ? 'Your other device'
              : liveNote.updatedByUid === 'system'
                ? 'System sync'
                : allMembers.find((m) => m.uid === liveNote.updatedByUid)?.displayName || 'Teammate';
          setPendingConflict({
            editorName,
            mergeResult: freshMerge,
            remoteNote: liveNote,
            isPreSavePrompt: true,
          });
          return;
        }
        initialNoteSnapshotRef.current = remoteFields;
        finalizeAndCommitNote(freshMerge.merged);
        return;
      }
    }

    finalizeAndCommitNote(payload);
  };

  const buildNoteSignature = (src: {
    title?: string;
    content?: string;
    noteListId?: string | null;
    color?: string | null;
    pinned?: boolean;
    isPrivate?: boolean;
    assignedUserIds?: string[];
    tagIds?: string[];
    checklist?: NoteChecklistItem[];
    attachments?: NoteAttachment[];
    customFields?: NoteCustomField[];
  }) =>
    JSON.stringify({
      title: (src.title || '').trim(),
      content: src.content || '',
      noteListId: src.noteListId ?? null,
      color: src.color ?? null,
      pinned: Boolean(src.pinned),
      isPrivate: Boolean(src.isPrivate),
      assignedUserIds: src.assignedUserIds || [],
      tagIds: src.tagIds || [],
      checklist: src.checklist || [],
      attachments: (src.attachments || []).map((a) => a.id),
      customFields: src.customFields || [],
    });

  const currentSignature = buildNoteSignature({
    title,
    content,
    noteListId,
    color,
    pinned,
    isPrivate,
    assignedUserIds,
    tagIds,
    checklist,
    attachments,
    customFields,
  });
  const initialSignatureRef = useRef<string | null>(null);
  if (initialSignatureRef.current === null) {
    initialSignatureRef.current = currentSignature;
  }
  const baselineSignature =
    existingNote && initialNoteSnapshotRef.current
      ? buildNoteSignature(initialNoteSnapshotRef.current)
      : initialSignatureRef.current;
  const isDirty =
    currentSignature !== baselineSignature ||
    unsavedUploads.length > 0 ||
    newCheckItem.trim().length > 0 ||
    fieldValue.trim().length > 0;

  const handleCancel = () => {
    if (uploading) {
      pushToast('Please wait for attachment upload to finish');
      return;
    }
    if (isDirty && !window.confirm('Discard unsaved note changes?')) {
      return;
    }
    unsavedUploads.forEach((p) => {
      void deleteAttachmentFromStorage(p);
    });
    onClose();
  };

  const handleShareNote = async () => {
    const { checklist: finalChecklist, customFields: finalCustomFields } = finalizeNoteDraft({
      checklist,
      pendingCheckItem: newCheckItem,
      customFields,
      pendingFieldType: fieldType,
      pendingFieldLabel: fieldLabel,
      pendingFieldValue: fieldValue,
      pendingFieldMasked: fieldMasked,
    });
    const payload = formatNoteForShare({
      title,
      content,
      customFields: finalCustomFields,
      checklist: finalChecklist,
    });
    const result = await shareTextOut(payload);
    if (result === 'clipboard') {
      pushToast('Note details copied to clipboard');
    } else if (result === 'failed') {
      pushToast('Nothing to share yet');
    }
  };

  const createdLabel = existingNote ? formatCreatedDateTime(existingNote.createdAt) : '';

  const selectedFieldMeta = FIELD_TYPES.find((f) => f.type === fieldType) || FIELD_TYPES[0];

  return (
    <ModalDialog
      as="form"
      onClose={handleCancel}
      ariaLabel={existingNote ? 'Edit Note' : 'New Note'}
      onSubmit={handleSave}
      onPaste={handlePaste}
    >
      <div className="dialog-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 18 }}>{existingNote ? 'Edit Note' : 'New Note'}</h2>
            <LiveSyncBadge isShared={isSharedLive} lastRemoteSyncLabel={lastRemoteSyncLabel} />
            <button
              type="button"
              className={`chip ${pinned ? 'selected' : ''}`}
              onClick={() => setPinned((v) => !v)}
              title="Pin note to top"
            >
              <Icon name="push_pin" size={15} filled={pinned} />
              {pinned ? 'Pinned' : 'Pin'}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void handleShareNote()}
              aria-label="Share note"
              title="Share note text and custom fields to another app"
            >
              <Icon name="share" size={20} />
            </button>
            <button type="button" className="icon-btn" onClick={handleCancel} aria-label="Close">
              <Icon name="close" />
            </button>
          </div>
        </div>

        <div className="dialog-body">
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
          <div className="field-group">
            <label className="field-label">Title</label>
            <input
              type="text"
              className="m3-input"
              placeholder="Note title…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus={
                typeof window === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches
              }
            />
          </div>

          <div className="field-group">
            <label className="field-label">Notes</label>
            <textarea
              className="m3-textarea"
              rows={3}
              placeholder="Write anything down…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </div>

          {/* Checklist / List of stuff */}
          <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="checklist" size={18} style={{ color: 'var(--md-primary)' }} />
              Checklist / List Items ({checklist.length})
            </div>
            {checklist.map((item) => {
              const isRemotelyUpdated = highlightedChecklistIds.includes(item.id);
              return (
                <div
                  key={item.id}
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
                    checked={item.done}
                    onChange={() =>
                      syncChecklistLive(
                        checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c))
                      )
                    }
                  />
                  <span style={{ flex: 1, textDecoration: item.done ? 'line-through' : 'none' }}>
                    {item.text}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 26, height: 26 }}
                    aria-label={`Remove item ${item.text}`}
                    onClick={() => syncChecklistLive(checklist.filter((c) => c.id !== item.id))}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="m3-input"
                placeholder="Add item or paste a list…"
                value={newCheckItem}
                onChange={(e) => setNewCheckItem(e.target.value)}
                onPaste={handleChecklistPaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChecklistItem();
                  }
                }}
              />
              <button type="button" className="btn btn-tonal" onClick={addChecklistItem}>
                Add
              </button>
            </div>
          </div>

          {/* Custom Fields (Phone with mask + tel:, Secret, URL, Address, Email, Text) */}
          <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="tune" size={18} style={{ color: 'var(--md-primary)' }} />
              Custom Fields (Phone, Codes, Links, Addresses)
            </div>

            {customFields.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {customFields.map((f) => {
                  const meta = FIELD_TYPES.find((ft) => ft.type === f.type);
                  return (
                    <div
                      key={f.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'var(--md-surface-container-lowest)',
                        border: '1px solid var(--md-outline-variant)',
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <Icon name={meta?.icon || 'label'} size={16} style={{ color: 'var(--md-primary)' }} />
                        <strong>{f.label}:</strong>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.value}
                        </span>
                        {f.masked && (
                          <span className="meta-badge private" style={{ fontSize: 10.5 }}>
                            Masked
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 26, height: 26 }}
                        aria-label={`Remove field ${f.label}`}
                        onClick={() => setCustomFields((prev) => prev.filter((item) => item.id !== f.id))}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid-2">
              <select
                className="m3-select"
                value={fieldType}
                onChange={(e) => {
                  const next = e.target.value as NoteFieldType;
                  setFieldType(next);
                  setFieldMasked(next === 'phone' || next === 'secret');
                }}
              >
                {FIELD_TYPES.map((ft) => (
                  <option key={ft.type} value={ft.type}>
                    {ft.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="m3-input"
                placeholder="Label (e.g. Plumber, Gate Code)"
                value={fieldLabel}
                onChange={(e) => setFieldLabel(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type={fieldType === 'phone' ? 'tel' : 'text'}
                className="m3-input"
                style={{ flex: 1, minWidth: 160 }}
                placeholder={selectedFieldMeta.placeholder}
                value={fieldValue}
                onChange={(e) =>
                  setFieldValue(
                    fieldType === 'phone' ? formatPhoneInput(e.target.value) : e.target.value
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomField();
                  }
                }}
              />
              {(fieldType === 'phone' || fieldType === 'secret') && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={fieldMasked}
                    onChange={(e) => setFieldMasked(e.target.checked)}
                  />
                  Mask
                </label>
              )}
              <button type="button" className="btn btn-tonal btn-sm" onClick={addCustomField}>
                Add Field
              </button>
            </div>
          </div>

          {/* Attachments (Images & Files up to 10 MB) */}
          <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="attach_file" size={18} style={{ color: 'var(--md-primary)' }} />
                Attachments ({attachments.length})
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <label className="btn btn-outlined btn-sm" style={{ cursor: 'pointer' }}>
                  <Icon name="add_photo_alternate" size={16} />
                  {uploading ? 'Uploading…' : 'Image'}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleImageUpload}
                    style={{ display: 'none' }}
                    disabled={uploading}
                  />
                </label>
                <label
                  className="btn btn-outlined btn-sm"
                  style={{ cursor: 'pointer' }}
                  title="Attach PDF, document, or file (up to 10 MB)"
                >
                  <Icon name="upload_file" size={16} />
                  {uploading ? 'Uploading…' : 'File (≤10 MB)'}
                  <input
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                    style={{ display: 'none' }}
                    disabled={uploading}
                  />
                </label>
              </div>
            </div>

            {attachments.some((a) => isImageAttachment(a)) && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
                {attachments
                  .filter((att) => isImageAttachment(att))
                  .map((att) => (
                    <div
                      key={att.id}
                      style={{
                        position: 'relative',
                        borderRadius: 10,
                        overflow: 'hidden',
                        border: '1px solid var(--md-outline-variant)',
                        aspectRatio: '1',
                      }}
                    >
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        onClick={() => setLightboxImage({ src: att.dataUrl, name: att.name })}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                          cursor: 'pointer',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id));
                        }}
                        style={{
                          position: 'absolute',
                          top: 4,
                          right: 4,
                          width: 24,
                          height: 24,
                          borderRadius: '50%',
                          border: 'none',
                          background: 'rgba(0,0,0,0.65)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                        }}
                        aria-label={`Remove ${att.name}`}
                        title="Remove image"
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                  ))}
              </div>
            )}

            {attachments.some((a) => !isImageAttachment(a)) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {attachments
                  .filter((att) => !isImageAttachment(att))
                  .map((att) => (
                    <div
                      key={att.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: 'var(--md-surface-container)',
                        border: '1px solid var(--md-outline-variant)',
                      }}
                    >
                      <a
                        href={getSafeAttachmentHref(att.dataUrl) ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          void openNoteAttachment(att);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          minWidth: 0,
                          flex: 1,
                          textDecoration: 'none',
                          color: 'var(--md-on-surface)',
                        }}
                        title={`Open ${att.name}`}
                      >
                        <Icon
                          name={getFileIconName(att.mimeType, att.name)}
                          size={19}
                          style={{ color: 'var(--md-primary)', flexShrink: 0 }}
                        />
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {att.name}
                        </span>
                        {att.sizeBytes ? (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: 'var(--md-on-surface-variant)',
                              flexShrink: 0,
                            }}
                          >
                            {formatFileSize(att.sizeBytes)}
                          </span>
                        ) : null}
                        <Icon
                          name="open_in_new"
                          size={14}
                          style={{ color: 'var(--md-on-surface-variant)', flexShrink: 0 }}
                        />
                      </a>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 26, height: 26 }}
                        onClick={() => {
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id));
                        }}
                        aria-label={`Remove ${att.name}`}
                        title="Remove file"
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {lightboxImage && (
            <ImageLightbox
              src={lightboxImage.src}
              alt={lightboxImage.name}
              onClose={() => setLightboxImage(null)}
            />
          )}

          {/* Note List Selector */}
          {visibleNoteLists.length > 0 && (
            <div className="field-group">
              <label className="field-label" htmlFor="note-editor-list">
                Note List / Folder
              </label>
              <select
                id="note-editor-list"
                className="m3-select"
                value={noteListId ?? ''}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  setNoteListId(nextId);
                  const chosen = visibleNoteLists.find((l) => l.id === nextId);
                  if (chosen?.isPrivate) setIsPrivate(true);
                }}
              >
                <option value="">Uncategorized</option>
                {visibleNoteLists.map((nl) => (
                  <option key={nl.id} value={nl.id}>
                    {nl.name} {nl.isPrivate ? '(Private)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Note Tint, Privacy & Tags */}
          {allMembers.length > 1 && (
            <div className="field-group">
              <label className="field-label">
                Assign / Share With {isPrivate ? '(Private — only you)' : '(tap to select one or more)'}
              </label>
              <MemberPickerChips
                members={allMembers}
                currentUserUid={currentUser.uid}
                selectedUids={isPrivate ? [currentUser.uid] : assignedUserIds}
                onChange={setAssignedUserIds}
                disabled={isPrivate}
                allowEmpty
              />
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="field-label" style={{ marginRight: 4 }}>Color:</span>
              {NOTE_TINTS.map((tint) => (
                <button
                  key={tint.label}
                  type="button"
                  title={tint.label}
                  onClick={() => setColor(tint.value)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: tint.value || 'var(--md-surface-container-lowest)',
                    border:
                      color === tint.value
                        ? '2.5px solid var(--md-primary)'
                        : '1px solid var(--md-outline)',
                  }}
                />
              ))}
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              <Icon name="lock" size={15} />
              Private note
            </label>
          </div>

          {tags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tags.map((tag) => {
                const selected = tagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    className={`chip ${selected ? 'selected' : ''}`}
                    style={selected ? { background: `${tag.color}22`, color: tag.color } : undefined}
                    onClick={() =>
                      setTagIds((prev) =>
                        prev.includes(tag.id) ? prev.filter((id) => id !== tag.id) : [...prev, tag.id]
                      )
                    }
                  >
                    #{tag.name}
                  </button>
                );
              })}
            </div>
          )}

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

        <div
          className="dialog-footer"
          style={{
            flexWrap: 'wrap',
            gap: 8,
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {existingNote && (
              <>
                <button
                  type="button"
                  className="btn btn-danger-text btn-sm"
                  style={{ whiteSpace: 'nowrap' }}
                  disabled={uploading}
                  onClick={() => {
                    deleteNote(existingNote.id);
                    onClose();
                  }}
                >
                  <Icon name="delete" size={16} />
                  Delete
                </button>
                <button
                  type="button"
                  className="btn btn-outlined btn-sm"
                  style={{ whiteSpace: 'nowrap' }}
                  disabled={uploading}
                  title="Create a task from this note and keep the note"
                  onClick={() => {
                    const { checklist: finalChecklist, customFields: finalCustomFields } =
                      finalizeNoteDraft({
                        checklist,
                        pendingCheckItem: newCheckItem,
                        customFields,
                        pendingFieldType: fieldType,
                        pendingFieldLabel: fieldLabel,
                        pendingFieldValue: fieldValue,
                        pendingFieldMasked: fieldMasked,
                      });
                    const freshPayload: Partial<Note> = {
                      title: title.trim() || 'Untitled Note',
                      content,
                      noteListId,
                      color,
                      pinned,
                      isPrivate,
                      assignedUserIds: isPrivate ? [currentUser.uid] : assignedUserIds,
                      tagIds,
                      checklist: finalChecklist,
                      attachments,
                      customFields: finalCustomFields,
                    };
                    if (isDirty) {
                      const deltaPatch = initialNoteSnapshotRef.current
                        ? (buildChangedFieldsPatch(
                            initialNoteSnapshotRef.current,
                            freshPayload
                          ) as Partial<Note>)
                        : freshPayload;
                      if (Object.keys(deltaPatch).length > 0) {
                        updateNote(existingNote.id, deltaPatch);
                      }
                    }
                    const pathsToDelete = computeStoragePathsToDeleteOnCommit({
                      initialAttachments: initialAttachmentsRef.current,
                      baseAttachments: baseFieldsRef.current?.attachments,
                      unsavedUploads,
                      finalCommittedAttachments: freshPayload.attachments || [],
                      otherTasks: allTasks,
                      otherNotes: allNotes.filter((n) => n.id !== existingNote.id),
                    });
                    pathsToDelete.forEach((p) => {
                      void deleteAttachmentFromStorage(p);
                    });
                    convertNoteToTask(existingNote.id, freshPayload, { deleteOriginal: false });
                    onClose();
                  }}
                >
                  <Icon name="content_copy" size={15} />
                  Copy to Task
                </button>
                <button
                  type="button"
                  className="btn btn-outlined btn-sm"
                  style={{ whiteSpace: 'nowrap' }}
                  disabled={uploading}
                  title="Convert this note into a task and remove the note"
                  onClick={() => {
                    const { checklist: finalChecklist, customFields: finalCustomFields } =
                      finalizeNoteDraft({
                        checklist,
                        pendingCheckItem: newCheckItem,
                        customFields,
                        pendingFieldType: fieldType,
                        pendingFieldLabel: fieldLabel,
                        pendingFieldValue: fieldValue,
                        pendingFieldMasked: fieldMasked,
                      });
                    const freshPayload: Partial<Note> = {
                      title: title.trim() || 'Untitled Note',
                      content,
                      noteListId,
                      color,
                      pinned,
                      isPrivate,
                      assignedUserIds: isPrivate ? [currentUser.uid] : assignedUserIds,
                      tagIds,
                      checklist: finalChecklist,
                      attachments,
                      customFields: finalCustomFields,
                    };
                    convertNoteToTask(existingNote.id, freshPayload, { deleteOriginal: true });
                    onClose();
                  }}
                >
                  <Icon name="add_task" size={16} />
                  Convert to Task
                </button>
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-text btn-sm"
              onClick={handleCancel}
              disabled={uploading}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-filled btn-sm"
              style={{ whiteSpace: 'nowrap' }}
              disabled={uploading}
            >
              {uploading ? 'Uploading…' : existingNote ? 'Save Note' : 'Create Note'}
            </button>
          </div>
        </div>
    </ModalDialog>
  );
};
