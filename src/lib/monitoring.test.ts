import { describe, it, expect } from 'vitest';
import type { ErrorEvent } from '@sentry/react';
import { scrubBreadcrumb, scrubSentryEvent, scrubText, scrubUrl } from './monitoring';

describe('monitoring PII & task-content scrubbing', () => {
  it('redacts emails, phone numbers, and bearer tokens from text', () => {
    expect(scrubText('Failed for alice@example.com with Bearer eyJ123.abc.def')).toBe(
      'Failed for [redacted-email] with Bearer [redacted-token]'
    );
    expect(scrubText('Call (555) 123-4567 about task')).toBe('Call [redacted-phone] about task');
  });

  it('scrubs OAuth and Web Share Target query params from URLs', () => {
    expect(
      scrubUrl('https://bandwidth-tasks-app.web.app/api/gcal-oauth-callback?code=abc&state=xyz&ok=1')
    ).toBe(
      'https://bandwidth-tasks-app.web.app/api/gcal-oauth-callback?code=%5Bredacted%5D&state=%5Bredacted%5D&ok=1'
    );
    expect(scrubUrl('/share?title=Secret+Task&text=Private+Note')).toBe(
      '/share?title=%5Bredacted%5D&text=%5Bredacted%5D'
    );
  });

  it('strips DOM text from ui.click and ui.input breadcrumbs', () => {
    const click = scrubBreadcrumb({
      category: 'ui.click',
      message: 'button.task-card > "Buy engagement ring"',
    });
    expect(click.message).toBe('ui.click');

    const nav = scrubBreadcrumb({
      category: 'navigation',
      data: {
        from: '/share?title=My+Secret',
        to: '/today',
      },
    });
    expect(nav.data?.from).toBe('/share?title=%5Bredacted%5D');
    expect(nav.data?.to).toBe('/today');
  });

  it('strips user PII, sensitive headers, and redacts exception messages', () => {
    const event = {
      message: 'Sync error for bob@example.com',
      user: {
        id: 'uid-123',
        email: 'bob@example.com',
        username: 'Bob Smith',
        ip_address: '1.2.3.4',
      },
      request: {
        url: 'https://bandwidth-tasks-app.web.app/?access_token=secret123',
        headers: {
          Authorization: 'Bearer secret123',
          Cookie: 'session=abc',
          'User-Agent': 'Chrome',
        },
      },
      exception: {
        values: [
          {
            type: 'Error',
            value: 'Token Bearer abc.def failed for bob@example.com',
          },
        ],
      },
    } as unknown as ErrorEvent;

    const scrubbed = scrubSentryEvent(event);
    expect(scrubbed.user).toEqual({ id: 'uid-123' });
    expect(scrubbed.message).toBe('Sync error for [redacted-email]');
    expect(scrubbed.request?.url).toBe(
      'https://bandwidth-tasks-app.web.app/?access_token=%5Bredacted%5D'
    );
    expect(scrubbed.request?.headers).toEqual({ 'User-Agent': 'Chrome' });
    expect(scrubbed.exception?.values?.[0].value).toBe(
      'Token Bearer [redacted-token] failed for [redacted-email]'
    );
  });
});
