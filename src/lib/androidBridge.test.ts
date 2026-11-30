import { describe, expect, it } from 'vitest';
import { parseSharedContentToPrefill } from './androidBridge';

describe('parseSharedContentToPrefill', () => {
  it('uses explicit subject as title and keeps shared URL in notes (Chrome share pattern)', () => {
    const res = parseSharedContentToPrefill({
      title: 'Best Pasta Recipe - NYT Cooking',
      text: 'https://cooking.nytimes.com/recipes/12345',
    });
    expect(res.title).toBe('Best Pasta Recipe - NYT Cooking');
    expect(res.notes).toBe('https://cooking.nytimes.com/recipes/12345');
    expect(res.attachments).toHaveLength(0);
  });

  it('derives readable domain title when only a bare URL is shared', () => {
    const res = parseSharedContentToPrefill({
      text: 'https://www.homedepot.com/p/filter-123',
    });
    expect(res.title).toBe('Check homedepot.com');
    expect(res.notes).toBe('https://www.homedepot.com/p/filter-123');
  });

  it('splits multiline shared text into first-line title and full notes', () => {
    const res = parseSharedContentToPrefill({
      text: 'Pick up prescription\nRefill #884921 before 6pm',
    });
    expect(res.title).toBe('Pick up prescription');
    expect(res.notes).toBe('Pick up prescription\nRefill #884921 before 6pm');
  });

  it('creates image attachments and fallback title when only screenshots are shared', () => {
    const res = parseSharedContentToPrefill({
      images: ['data:image/jpeg;base64,AAA'],
      nowIso: '2026-11-30T12:00:00.000Z',
    });
    expect(res.title).toBe('Shared screenshot / image');
    expect(res.attachments).toHaveLength(1);
    expect(res.attachments[0].dataUrl).toBe('data:image/jpeg;base64,AAA');
  });
});
