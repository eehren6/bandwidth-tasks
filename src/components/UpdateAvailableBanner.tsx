import React, { useState } from 'react';
import { AvailableUpdate } from '../lib/updater';
import { downloadAndInstallAndroidUpdate } from '../lib/androidBridge';
import { Icon } from './Icon';

interface UpdateAvailableBannerProps {
  update: AvailableUpdate;
  onDismiss: () => void;
  onStatusToast: (msg: string) => void;
}

export const UpdateAvailableBanner: React.FC<UpdateAvailableBannerProps> = ({
  update,
  onDismiss,
  onStatusToast,
}) => {
  const [downloading, setDownloading] = useState(false);

  const handleInstall = async () => {
    if (update.platform === 'web') {
      window.location.reload();
      return;
    }
    setDownloading(true);
    try {
      const res = await downloadAndInstallAndroidUpdate(update.downloadUrl);
      if (res.needsPermission) {
        onStatusToast('Enable "Allow from this source" in Android Settings, then tap Install again');
      } else if (res.ok) {
        onStatusToast('Opening Android installer…');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      onStatusToast(`${msg} — opening browser link instead`);
      window.open(update.downloadUrl, '_blank');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        top: 14,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 125,
        width: 'min(94vw, 480px)',
        padding: '12px 14px',
        borderRadius: 16,
        background: 'var(--md-surface-container-high)',
        color: 'var(--md-on-surface)',
        border: '1.5px solid var(--md-primary)',
        boxShadow: '0 10px 28px rgba(0,0,0,0.24)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        animation: 'celebrationPop 0.3s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            background: 'var(--md-primary-container)',
            color: 'var(--md-on-primary-container)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            marginTop: 1,
          }}
        >
          <Icon name="system_update" size={20} />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 14 }}>New Update Available</span>
            {update.commitSha && (
              <span
                className="meta-badge"
                style={{ fontSize: 11, padding: '1px 7px', fontFamily: 'monospace' }}
              >
                {update.commitSha}
              </span>
            )}
          </div>
          <div
            style={{
              fontSize: 12.5,
              color: 'var(--md-on-surface-variant)',
              marginTop: 3,
              lineHeight: 1.35,
            }}
          >
            {update.summary}
          </div>
        </div>

        <button
          type="button"
          className="icon-btn"
          style={{ width: 28, height: 28, flexShrink: 0 }}
          onClick={onDismiss}
          aria-label="Dismiss update"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          paddingTop: 4,
          borderTop: '1px solid var(--md-outline-variant)',
        }}
      >
        <a
          href={update.changelogUrl}
          target="_blank"
          rel="noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--md-primary)',
            textDecoration: 'none',
          }}
        >
          View full change list
          <Icon name="open_in_new" size={14} />
        </a>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="btn btn-text btn-sm" onClick={onDismiss}>
            Later
          </button>
          <button
            type="button"
            className="btn btn-filled btn-sm"
            disabled={downloading}
            onClick={handleInstall}
            style={{ whiteSpace: 'nowrap' }}
          >
            <Icon name={update.platform === 'web' ? 'refresh' : 'download'} size={15} />
            {downloading
              ? 'Downloading…'
              : update.platform === 'web'
              ? 'Reload Now'
              : 'Download & Install'}
          </button>
        </div>
      </div>
    </div>
  );
};
