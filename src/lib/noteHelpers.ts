import { NoteChecklistItem, NoteCustomField, NoteFieldType } from '../types/models';
import { formatPhoneInput } from './phoneUtils';

export function getDefaultCustomFieldLabel(type: NoteFieldType): string {
  switch (type) {
    case 'phone':
      return 'Phone';
    case 'secret':
      return 'Code';
    case 'url':
      return 'Website';
    case 'email':
      return 'Email';
    case 'address':
      return 'Address';
    case 'text':
    default:
      return 'Note';
  }
}

export function buildCustomField(params: {
  type: NoteFieldType;
  label: string;
  value: string;
  masked: boolean;
  id?: string;
}): NoteCustomField | null {
  const trimmedValue = params.value.trim();
  if (!trimmedValue) return null;

  const formattedValue =
    params.type === 'phone' ? formatPhoneInput(trimmedValue) : trimmedValue;
  const resolvedLabel = params.label.trim() || getDefaultCustomFieldLabel(params.type);

  return {
    id: params.id || `cf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    label: resolvedLabel,
    type: params.type,
    value: formattedValue,
    masked: params.type === 'phone' || params.type === 'secret' ? params.masked : false,
  };
}

export function parseBulkChecklistText(rawText: string): Array<{ text: string; done: boolean }> {
  if (!rawText) return [];
  const items: Array<{ text: string; done: boolean }> = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const checkboxMatch = /^(?:[-*•–—]\s*)?(?:\[([ xX])\]|([☐☑✓✔]))\s*(.+)$/.exec(trimmed);
    if (checkboxMatch) {
      const boxChar = checkboxMatch[1] || checkboxMatch[2] || '';
      const text = checkboxMatch[3].trim();
      if (text) {
        const done = boxChar.toLowerCase() === 'x' || boxChar === '☑' || boxChar === '✓' || boxChar === '✔';
        items.push({ text, done });
      }
      continue;
    }

    const stripped = trimmed.replace(/^(?:[-*•–—]\s+|\(?\d+[.)]\s+)/, '').trim();
    if (stripped) {
      items.push({ text: stripped, done: false });
    }
  }
  return items;
}

export function buildChecklistItemsFromText(rawText: string): NoteChecklistItem[] {
  const parsed = parseBulkChecklistText(rawText);
  const ts = Date.now();
  return parsed.map((item, idx) => ({
    id: `nc-${ts}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    text: item.text,
    done: item.done,
  }));
}

export function finalizeNoteDraft(params: {
  checklist: NoteChecklistItem[];
  pendingCheckItem: string;
  customFields: NoteCustomField[];
  pendingFieldType: NoteFieldType;
  pendingFieldLabel: string;
  pendingFieldValue: string;
  pendingFieldMasked: boolean;
}): {
  checklist: NoteChecklistItem[];
  customFields: NoteCustomField[];
} {
  const nextChecklist = [...params.checklist, ...buildChecklistItemsFromText(params.pendingCheckItem)];

  const nextCustomFields = [...params.customFields];
  const pendingField = buildCustomField({
    type: params.pendingFieldType,
    label: params.pendingFieldLabel,
    value: params.pendingFieldValue,
    masked: params.pendingFieldMasked,
  });
  if (pendingField) {
    nextCustomFields.push(pendingField);
  }

  return {
    checklist: nextChecklist,
    customFields: nextCustomFields,
  };
}
