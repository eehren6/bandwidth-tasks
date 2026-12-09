import { describe, expect, it } from 'vitest';
import { resolveAuthDomain } from './firebase';

describe('resolveAuthDomain', () => {
  it('uses same-origin .web.app host when served from Firebase Hosting .web.app', () => {
    expect(
      resolveAuthDomain(
        'bandwidth-tasks-app.firebaseapp.com',
        'bandwidth-tasks-app',
        'bandwidth-tasks-app.web.app'
      )
    ).toBe('bandwidth-tasks-app.web.app');
  });

  it('uses same-origin .firebaseapp.com host when served from .firebaseapp.com', () => {
    expect(
      resolveAuthDomain(
        'bandwidth-tasks-app.web.app',
        'bandwidth-tasks-app',
        'bandwidth-tasks-app.firebaseapp.com'
      )
    ).toBe('bandwidth-tasks-app.firebaseapp.com');
  });

  it('keeps configured authDomain on localhost and Capacitor Android', () => {
    expect(
      resolveAuthDomain(
        'bandwidth-tasks-app.firebaseapp.com',
        'bandwidth-tasks-app',
        'localhost'
      )
    ).toBe('bandwidth-tasks-app.firebaseapp.com');
  });

  it('returns undefined when authDomain is not configured', () => {
    expect(resolveAuthDomain(undefined, 'bandwidth-tasks-app', 'bandwidth-tasks-app.web.app')).toBe(
      undefined
    );
  });
});
