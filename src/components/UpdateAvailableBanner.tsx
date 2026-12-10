import React, { useState } from 'react';
import { AvailableUpdate } from '../lib/updater';
import { downloadAndInstallAndroidUpdate, openExternalUrl } from '../lib/androidBridge';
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
      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg?.waiting) {
            let reloaded = false;
            const doReload = () => {
              if (reloaded) return;
              reloaded = true;
              window.location.reload();
            };
            navigator.serviceWorker.addEventListener('controllerchange', doReload, { once: true });
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            window.setTimeout(doReload, 1500);
            return;
          }
        } catch {
          // Fall back to direct reload
        }
      }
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
      openExternalUrl(update.downloadUrl);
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
        top: 'calc(env(safe-area-inset-top, 0px) + 64px)',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 125,
        width: 'min(92vw, 460px)',
        padding: '13px 15px',
        borderRadius: 18,
        background: 'var(--md-surface-container-lowest)',
        color: 'var(--md-on-surface)',
        border: '1.5px solid var(--md-primary)',
        boxShadow: '0 12px 32px rgba(0,0,0,0.22)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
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
        <button
          type="button"
          onClick={() => openExternalUrl(update.changelogUrl)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--md-primary)',
            background: 'transparent',
            border: 'none',
            padding: '4px 2px',
            cursor: 'pointer',
          }}
        >
          View full change list
          <Icon name="open_in_new" size={14} />
        </button>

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
