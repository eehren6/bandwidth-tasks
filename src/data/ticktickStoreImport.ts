import { Note, Tag, Task, TaskList } from '../types/models';
import { TickTickImportPreview } from '../lib/ticktickImport';
import { IMPORT_COLORS, makeId } from './storeHelpers';

export interface BuiltTickTickImport {
  newLists: TaskList[];
  newTags: Tag[];
  newTasks: Task[];
  newNotes: Note[];
  stats: {
    listsCreated: number;
    tagsCreated: number;
    tasksImported: number;
    notesImported: number;
  };
}

function deterministicImportId(prefix: 'task' | 'note', tickTickId: string, fallback: () => string): string {
  const clean = tickTickId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean ? `${prefix}-tt-${clean}` : fallback();
}

export function buildTickTickImportRecords(params: {
  preview: TickTickImportPreview;
  existingLists: TaskList[];
  existingTags: Tag[];
  activeHouseholdId: string;
  currentUserUid: string;
  fallbackListId: string;
  nowIso: string;
}): BuiltTickTickImport {
  const {
    preview,
    existingLists,
    existingTags,
    activeHouseholdId,
    currentUserUid,
    fallbackListId,
    nowIso,
  } = params;

  const existingListsByName = new Map<string, TaskList>();
  existingLists.forEach((l) => existingListsByName.set(l.name.toLowerCase(), l));

  const existingTagsByName = new Map<string, Tag>();
  existingTags.forEach((t) => existingTagsByName.set(t.name.toLowerCase(), t));

  const newLists: TaskList[] = [];
  let nextOrder = existingLists.length;
  for (const name of preview.listNames) {
    const key = name.toLowerCase();
    if (!existingListsByName.has(key)) {
      const list: TaskList = {
        id: makeId('list'),
        householdId: activeHouseholdId,
        name,
        description: preview.detectedSource ? `Imported from ${preview.detectedSource}` : 'Imported from CSV',
        icon: 'checklist',
        color: IMPORT_COLORS[nextOrder % IMPORT_COLORS.length],
        isPrivate: false,
        ownerId: currentUserUid,
        defaultSort: 'bandwidth_desc',
        defaultGroup: 'none',
        order: nextOrder++,
      };
      newLists.push(list);
      existingListsByName.set(key, list);
    }
  }

  const newTags: Tag[] = [];
  let tagColorIdx = existingTags.length;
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
    }
  }

  const newTasks: Task[] = preview.tasks.map((pt) => {
    const list = existingListsByName.get(pt.listName.toLowerCase());
    const mappedTagIds = pt.tags
      .map((tn) => existingTagsByName.get(tn.toLowerCase())?.id)
      .filter((id): id is string => Boolean(id));
    return {
      id: deterministicImportId('task', pt.tickTickId, () => makeId('task')),
      householdId: activeHouseholdId,
      listId: list?.id || fallbackListId,
      isPrivate: false,
      ownerId: currentUserUid,
      assigneeId: currentUserUid,
      assignmentStatus: 'accepted',
      assignedByUid: null,
      declineReason: null,
      title: pt.title,
      notes: pt.notes,
      attachments: [],
      tagIds: mappedTagIds,
      subtasks: pt.subtasks,
      status: pt.status,
      scheduledDate: pt.scheduledDate,
      scheduledTime: pt.scheduledTime,
      durationMinutes: pt.durationMinutes ?? null,
      complexity: pt.complexity,
      priority: pt.priority ?? 'none',
      bandwidthOverridePct: null,
      actualBandwidthPct: null,
      recurrence: pt.recurrence,
      reminders: [],
      googleCalendarEventId: null,
      gmailSource: null,
      completedAt: pt.completedAt,
      updatedByUid: currentUserUid,
      createdAt: pt.createdAt || nowIso,
      updatedAt: nowIso,
    };
  });

  const newNotes: Note[] = preview.notes.map((pn) => {
    const mappedTagIds = pn.tags
      .map((tn) => existingTagsByName.get(tn.toLowerCase())?.id)
      .filter((id): id is string => Boolean(id));
    return {
      id: deterministicImportId('note', pn.tickTickId, () => makeId('note')),
      householdId: activeHouseholdId,
      ownerId: currentUserUid,
      isPrivate: false,
      pinned: false,
      title: pn.title,
      content: pn.content,
      color: null,
      tagIds: mappedTagIds,
      checklist: pn.checklist,
      attachments: [],
      customFields: [],
      updatedByUid: currentUserUid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });

  return {
    newLists,
    newTags,
    newTasks,
    newNotes,
    stats: {
      listsCreated: newLists.length,
      tagsCreated: newTags.length,
      tasksImported: newTasks.length,
      notesImported: newNotes.length,
    },
  };
}
