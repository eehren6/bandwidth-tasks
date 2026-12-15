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

        <div
          style={{
            fontSize: 12,
            color: 'var(--md-on-surface-variant)',
            display: 'flex',
            alignItems: 'center',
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
        </div>
      </div>
    </div>
  );
};
