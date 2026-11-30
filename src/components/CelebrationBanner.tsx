import React, { useEffect, useRef } from 'react';
import { Icon } from './Icon';

interface CelebrationBannerProps {
  title: string;
  subtitle: string;
  onDismiss: () => void;
}

export const CelebrationBanner: React.FC<CelebrationBannerProps> = ({
  title,
  subtitle,
  onDismiss,
}) => {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    const timer = window.setTimeout(() => onDismissRef.current(), 5800);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        top: 'calc(env(safe-area-inset-top, 24px) + 64px)',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 130,
        width: 'min(92vw, 440px)',
        padding: '12px 14px',
        borderRadius: 18,
        background: 'linear-gradient(135deg, #1e8e3e 0%, #1a73e8 100%)',
        color: '#ffffff',
        boxShadow: '0 10px 30px rgba(26, 115, 232, 0.35)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        animation: 'celebrationPop 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <div
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          background: 'rgba(255,255,255,0.2)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Icon name="celebration" size={22} filled />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.25 }}>{title}</div>
        <div style={{ fontSize: 12.5, opacity: 0.92, marginTop: 2 }}>{subtitle}</div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss celebration"
        style={{
          border: 'none',
          background: 'rgba(255,255,255,0.18)',
          color: '#ffffff',
          width: 28,
          height: 28,
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
};
