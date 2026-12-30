import React from 'react';
import { useAppActions, useAppState } from '../data/store';
import { openExternalUrl } from '../lib/androidBridge';
import { Icon } from './Icon';

export const LoginScreen: React.FC = () => {
  const { authLoading } = useAppState();
  const { signInWithGoogle, enterPreviewMode } = useAppActions();

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'var(--md-surface-container-low)',
      }}
    >
      <div
        className="m3-card elevated"
        style={{
          maxWidth: 420,
          width: '100%',
          padding: '32px 28px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 18,
          borderRadius: 28,
        }}
      >
        <div
          style={{
            width: 60,
            height: 60,
            borderRadius: 20,
            background: 'var(--md-primary)',
            color: 'var(--md-on-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 6px 18px rgba(26, 115, 232, 0.25)',
          }}
        >
          <Icon name="speed" size={32} filled />
        </div>

        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>Bandwidth Tasks</h1>
          <p
            style={{
              margin: '8px 0 0',
              fontSize: 14,
              color: 'var(--md-on-surface-variant)',
              lineHeight: 1.5,
            }}
          >
            Plan your day by energy &amp; time, optionally sync with Google Calendar, share tasks
            with up to 5 Google accounts, and keep notes in sync across Android, Windows, and Web.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-filled"
          style={{
            width: '100%',
            padding: '13px 20px',
            fontSize: 15,
            borderRadius: 9999,
            gap: 10,
          }}
          disabled={authLoading}
          onClick={signInWithGoogle}
        >
          <Icon name="login" size={20} />
          {authLoading ? 'Checking Google Session…' : 'Sign in with Google'}
        </button>

        <button
          type="button"
          className="btn btn-text btn-sm"
          onClick={enterPreviewMode}
          style={{ color: 'var(--md-on-surface-variant)' }}
        >
          Or try offline Preview Mode
        </button>

        <details
          style={{
            width: '100%',
            textAlign: 'left',
            fontSize: 12.5,
            lineHeight: 1.5,
            color: 'var(--md-on-surface-variant)',
            background: 'var(--md-surface-container)',
            border: '1px solid var(--md-outline-variant)',
            borderRadius: 14,
            padding: '10px 14px',
          }}
        >
          <summary
            style={{
              cursor: 'pointer',
              fontWeight: 600,
              color: 'var(--md-on-surface)',
              userSelect: 'none',
            }}
          >
            How Bandwidth Tasks works &amp; uses Google Calendar
          </summary>
          <ul
            style={{
              margin: '10px 0 0',
              paddingLeft: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <li>
              <strong>Personal Daily Bandwidth:</strong> Estimates each task&rsquo;s time and energy
              against your private daily capacity bar.
            </li>
            <li>
              <strong>Optional Google Calendar 2-Way Sync:</strong> If you connect Google Calendar
              in Settings, Bandwidth Tasks reads selected calendars to display appointments in Today
              and include their duration in your personal capacity, and creates or updates calendar
              events for your scheduled tasks.
            </li>
            <li>
              <strong>Private &amp; Shared Workspaces:</strong> Collaborate with up to 5 Google
              accounts while keeping your daily Bandwidth score and Private items strictly private
              to you.
            </li>
          </ul>
        </details>

        <div
          style={{
            fontSize: 12,
            color: 'var(--md-on-surface-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginTop: 2,
          }}
        >
          <a
            href="/privacy.html"
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openExternalUrl('https://bandwidth-tasks-app.web.app/privacy.html');
            }}
            style={{ color: 'var(--md-primary)', textDecoration: 'none', fontWeight: 500 }}
          >
            Privacy Policy
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/terms.html"
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openExternalUrl('https://bandwidth-tasks-app.web.app/terms.html');
            }}
            style={{ color: 'var(--md-primary)', textDecoration: 'none', fontWeight: 500 }}
          >
            Terms of Service
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/delete-account.html"
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openExternalUrl('https://bandwidth-tasks-app.web.app/delete-account.html');
            }}
            style={{ color: 'var(--md-primary)', textDecoration: 'none', fontWeight: 500 }}
          >
            Delete Account
          </a>
        </div>
      </div>
    </div>
  );
};
