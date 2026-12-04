import { describe, it, expect } from 'vitest';
import {
  buildCustomField,
  finalizeNoteDraft,
  getDefaultCustomFieldLabel,
  parseBulkChecklistText,
} from './noteHelpers';

describe('noteHelpers', () => {
  it('provides sensible default labels for each custom field type', () => {
    expect(getDefaultCustomFieldLabel('phone')).toBe('Phone');
    expect(getDefaultCustomFieldLabel('secret')).toBe('Code');
    expect(getDefaultCustomFieldLabel('url')).toBe('Website');
    expect(getDefaultCustomFieldLabel('email')).toBe('Email');
    expect(getDefaultCustomFieldLabel('address')).toBe('Address');
    expect(getDefaultCustomFieldLabel('text')).toBe('Note');
  });

  it('builds a phone custom field even when label is omitted', () => {
    const field = buildCustomField({
      type: 'phone',
      label: '   ',
      value: '5551234567',
      masked: true,
      id: 'cf-1',
    });

    expect(field).toEqual({
      id: 'cf-1',
      label: 'Phone',
      type: 'phone',
      value: '(555) 123-4567',
      masked: true,
    });
  });

  it('returns null when value is blank', () => {
    expect(
      buildCustomField({
        type: 'phone',
        label: 'Plumber',
        value: '   ',
        masked: true,
      })
    ).toBeNull();
  });

  it('auto-commits pending custom field and checklist item on save', () => {
    const result = finalizeNoteDraft({
      checklist: [{ id: 'c1', text: 'Existing', done: false }],
      pendingCheckItem: 'Unclicked item',
      customFields: [],
      pendingFieldType: 'phone',
      pendingFieldLabel: '',
      pendingFieldValue: '5559876543',
      pendingFieldMasked: true,
    });

    expect(result.checklist).toHaveLength(2);
    expect(result.checklist[1].text).toBe('Unclicked item');
    expect(result.customFields).toHaveLength(1);
    expect(result.customFields[0]).toMatchObject({
      label: 'Phone',
      type: 'phone',
      value: '(555) 987-6543',
      masked: true,
    });
  });

  it('parses bulk multi-line, bulleted, numbered, and checkbox lists cleanly', () => {
    const raw = `
      - Milk
      * Eggs
      • Bread
      1. Apples
      2) Bananas
      - [ ] Dish soap
      - [x] Paper towels
      ✓ Trash bags

      Coffee beans
    `;
    expect(parseBulkChecklistText(raw)).toEqual([
      { text: 'Milk', done: false },
      { text: 'Eggs', done: false },
      { text: 'Bread', done: false },
      { text: 'Apples', done: false },
      { text: 'Bananas', done: false },
      { text: 'Dish soap', done: false },
      { text: 'Paper towels', done: true },
      { text: 'Trash bags', done: true },
      { text: 'Coffee beans', done: false },
    ]);
  });
});
