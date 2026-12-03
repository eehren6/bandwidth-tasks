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
  const nextChecklist = [...params.checklist];
  const trimmedCheck = params.pendingCheckItem.trim();
  if (trimmedCheck) {
    nextChecklist.push({
      id: `nc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      text: trimmedCheck,
      done: false,
    });
  }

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
