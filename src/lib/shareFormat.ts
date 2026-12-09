import { NoteChecklistItem, NoteCustomField, Subtask } from '../types/models';
import { formatFriendlyDate, formatTime12h } from './dateUtils';

export interface ShareTaskInput {
  title: string;
  notes?: string;
  listName?: string;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  subtasks?: Subtask[];
}

export interface ShareNoteInput {
  title: string;
  content?: string;
  customFields?: NoteCustomField[];
  checklist?: NoteChecklistItem[];
}

/**
 * Formats a task into a clean plain-text message suitable for Android Share / Web Share / clipboard.
 */
export function formatTaskForShare(input: ShareTaskInput): { title: string; text: string } {
  const cleanTitle = input.title.trim() || 'Task';
  const lines: string[] = [cleanTitle];

  const metaParts: string[] = [];
  if (input.listName && input.listName.trim()) {
    metaParts.push(`List: ${input.listName.trim()}`);
  }
  if (input.scheduledDate) {
    const dateLabel = formatFriendlyDate(input.scheduledDate);
    metaParts.push(
      input.scheduledTime ? `${dateLabel} at ${formatTime12h(input.scheduledTime)}` : dateLabel
    );
  }
  if (metaParts.length > 0) {
    lines.push(metaParts.join(' · '));
  }

  const cleanNotes = (input.notes || '').trim();
  if (cleanNotes) {
    lines.push('');
    lines.push(cleanNotes);
  }

  const subtasks = Array.isArray(input.subtasks) ? input.subtasks : [];
  if (subtasks.length > 0) {
    lines.push('');
    for (const st of subtasks) {
      const box = st.done ? '[x]' : '[ ]';
      lines.push(`${box} ${st.title}`);
    }
  }

  return {
    title: cleanTitle,
    text: lines.join('\n'),
  };
}

/**
 * Formats a note (including description, custom fields, and checklist) into plain text for sharing.
 */
export function formatNoteForShare(input: ShareNoteInput): { title: string; text: string } {
  const cleanTitle = input.title.trim() || 'Note';
  const lines: string[] = [cleanTitle];

  const cleanContent = (input.content || '').trim();
  if (cleanContent) {
    lines.push('');
    lines.push(cleanContent);
  }

  const customFields = Array.isArray(input.customFields) ? input.customFields : [];
  if (customFields.length > 0) {
    lines.push('');
    for (const f of customFields) {
      const label = f.label.trim() || f.type;
      lines.push(`${label}: ${f.value}`);
    }
  }

  const checklist = Array.isArray(input.checklist) ? input.checklist : [];
  if (checklist.length > 0) {
    lines.push('');
    for (const item of checklist) {
      const box = item.done ? '[x]' : '[ ]';
      lines.push(`${box} ${item.text}`);
    }
  }

  return {
    title: cleanTitle,
    text: lines.join('\n'),
  };
}
