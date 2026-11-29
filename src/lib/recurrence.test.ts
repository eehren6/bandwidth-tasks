import { describe, it, expect } from 'vitest';
import { formatRecurrenceSummary, getNextOccurrenceDate } from './recurrence';

describe('Recurrence Engine', () => {
  it('advances fixed weekly weekday schedule within the same week', () => {
    // 2026-11-23 is Monday (1). Mon/Wed/Fri -> Wednesday 2026-11-25
    const next = getNextOccurrenceDate('2026-11-23', '2026-11-23', {
      mode: 'fixed',
      interval: 1,
      unit: 'weeks',
      weekdays: [1, 3, 5],
    });
    expect(next).toBe('2026-11-25');
  });

  it('wraps fixed weekly weekday schedule across custom multi-week intervals', () => {
    // 2026-11-27 is Friday (5). Every 2 weeks on Mon(1)/Fri(5) -> Monday 2 weeks later (2026-12-07)
    const next = getNextOccurrenceDate('2026-11-27', '2026-11-27', {
      mode: 'fixed',
      interval: 2,
      unit: 'weeks',
      weekdays: [1, 5],
    });
    expect(next).toBe('2026-12-07');
  });

  it('computes after-completion recurrence from completion date, not original due date', () => {
    // Scheduled Nov 20, completed late on Nov 27, every 10 days after completion -> Dec 7
    const next = getNextOccurrenceDate('2026-11-20', '2026-11-27', {
      mode: 'after_completion',
      interval: 10,
      unit: 'days',
    });
    expect(next).toBe('2026-12-07');
  });

  it('returns null when next occurrence exceeds endDate', () => {
    const next = getNextOccurrenceDate('2026-11-27', '2026-11-27', {
      mode: 'fixed',
      interval: 7,
      unit: 'days',
      endDate: '2026-12-01',
    });
    expect(next).toBeNull();
  });

  it('formats human-readable summaries cleanly', () => {
    expect(
      formatRecurrenceSummary({ mode: 'fixed', interval: 1, unit: 'weeks', weekdays: [1, 3, 5] })
    ).toBe('Weekly on Mon, Wed, Fri');
    expect(
      formatRecurrenceSummary({ mode: 'after_completion', interval: 10, unit: 'days' })
    ).toBe('10 days after completion');
  });
});
