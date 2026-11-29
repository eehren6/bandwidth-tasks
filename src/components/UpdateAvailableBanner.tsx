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
        width: 'min(94vw, 460px)',
        padding: '11px 14px',
        borderRadius: 16,
        background: 'var(--md-surface-container-high)',
        color: 'var(--md-on-surface)',
        border: '1.5px solid var(--md-primary)',
        boxShadow: '0 8px 26px rgba(0,0,0,0.22)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        animation: 'celebrationPop 0.3s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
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
        }}
      >
        <Icon name="system_update" size={20} />
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.2 }}>
          Update Available {update.commitSha ? `(${update.commitSha})` : ''}
        </div>
        <div
          style={{
            fontSize: 12,
            color: 'var(--md-on-surface-variant)',
            marginTop: 2,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={update.summary}
        >
          {update.summary}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          className="btn btn-filled btn-sm"
          disabled={downloading}
          onClick={handleInstall}
          style={{ whiteSpace: 'nowrap' }}
        >
          {downloading
            ? 'Downloading…'
            : update.platform === 'web'
            ? 'Reload'
            : 'Install'}
        </button>
        <button
          type="button"
          className="icon-btn"
          style={{ width: 28, height: 28 }}
          onClick={onDismiss}
          aria-label="Dismiss update"
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  );
};
