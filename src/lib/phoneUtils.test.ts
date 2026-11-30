import { describe, expect, it } from 'vitest';
import { formatPhoneInput, maskPhoneNumber, toTelHref } from './phoneUtils';

describe('phoneUtils', () => {
  it('formats US 3, 6, 10, and >10 digit phone numbers cleanly', () => {
    expect(formatPhoneInput('555')).toBe('555');
    expect(formatPhoneInput('555123')).toBe('(555) 123');
    expect(formatPhoneInput('5551234567')).toBe('(555) 123-4567');
    expect(formatPhoneInput('15551234567')).toBe('+1 (555) 123-4567');
  });

  it('preserves international + prefix while stripping non-phone characters', () => {
    expect(formatPhoneInput('+44 20 7946 0958 abc')).toBe('+44 20 7946 0958 ');
  });

  it('masks 10-digit, short, and international numbers showing only last 4 digits', () => {
    expect(maskPhoneNumber('(555) 123-4567')).toBe('(•••) •••-4567');
    expect(maskPhoneNumber('1234')).toBe('••••');
    expect(maskPhoneNumber('+44 20 7946 0958')).toBe('••••-0958');
  });

  it('generates clean tel: hrefs and safe # fallback for empty input', () => {
    expect(toTelHref('(555) 123-4567')).toBe('tel:5551234567');
    expect(toTelHref('+1 (555) 123-4567')).toBe('tel:+15551234567');
    expect(toTelHref('   ')).toBe('#');
  });
});
