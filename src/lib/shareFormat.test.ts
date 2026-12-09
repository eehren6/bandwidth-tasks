import { describe, expect, it } from 'vitest';
import { formatNoteForShare, formatTaskForShare } from './shareFormat';

describe('shareFormat', () => {
  it('formats a task with list, schedule, notes, and subtasks', () => {
    const res = formatTaskForShare({
      title: 'Call plumber',
      notes: 'Ask about kitchen sink leak\nConfirm 2pm arrival',
      listName: 'Home fixes',
      scheduledDate: '2026-12-09',
      scheduledTime: '14:30',
      subtasks: [
        { id: '1', title: 'Find phone number', done: true },
        { id: '2', title: 'Book appointment', done: false },
      ],
    });

    expect(res.title).toBe('Call plumber');
    expect(res.text).toContain('Call plumber');
    expect(res.text).toContain('List: Home fixes');
    expect(res.text).toContain('2:30 PM');
    expect(res.text).toContain('Ask about kitchen sink leak');
    expect(res.text).toContain('[x] Find phone number');
    expect(res.text).toContain('[ ] Book appointment');
  });

  it('formats a note with content, custom fields, and checklist', () => {
    const res = formatNoteForShare({
      title: 'Plumber Contact',
      content: 'Recommended by neighbor',
      customFields: [
        { id: 'f1', label: 'Phone', type: 'phone', value: '(555) 123-4567', masked: true },
        { id: 'f2', label: 'Gate Code', type: 'secret', value: '4829#', masked: true },
      ],
      checklist: [
        { id: 'c1', text: 'Check invoice', done: false },
      ],
    });

    expect(res.title).toBe('Plumber Contact');
    expect(res.text).toContain('Plumber Contact');
    expect(res.text).toContain('Recommended by neighbor');
    expect(res.text).toContain('Phone: (555) 123-4567');
    expect(res.text).toContain('Gate Code: 4829#');
    expect(res.text).toContain('[ ] Check invoice');
  });
});
