import React from 'react';
import { Icon } from './Icon';
import { ConflictResolutionStrategy, FieldConflict } from '../lib/realtimeMerge';

interface LiveSyncBadgeProps {
  isShared: boolean;
  lastRemoteSyncLabel?: string | null;
}

export const LiveSyncBadge: React.FC<LiveSyncBadgeProps> = ({ isShared, lastRemoteSyncLabel }) => {
  if (!isShared) return null;
  return (
    <span
      className="chip"
      style={{
        height: 24,
        padding: '0 8px',
        fontSize: 11,
        fontWeight: 600,
        gap: 5,
        cursor: 'default',
        borderColor: 'rgba(22, 163, 74, 0.35)',
        background: 'rgba(22, 163, 74, 0.1)',
        color: '#15803d',
      }}
      title={lastRemoteSyncLabel || 'Shared item — checklist & edits sync in real time'}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: '#16a34a',
          display: 'inline-block',
          flexShrink: 0,
        }}
      />
      {lastRemoteSyncLabel || 'Live'}
    </span>
  );
};

interface RealtimeConflictBannerProps {
  editorName: string;
  conflicts: FieldConflict[];
  isPreSavePrompt?: boolean;
  onResolve: (strategy: ConflictResolutionStrategy) => void;
  onDismissPreSave?: () => void;
}

export const RealtimeConflictBanner: React.FC<RealtimeConflictBannerProps> = ({
  editorName,
  conflicts,
  isPreSavePrompt = false,
  onResolve,
  onDismissPreSave,
}) => {
  if (conflicts.length === 0) return null;
  const fieldLabels = conflicts.map((c) => c.label).join(', ');
  const canKeepBoth = conflicts.some((c) => c.canAppendBoth);

  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px',
        marginBottom: 12,
        borderRadius: 12,
        border: `1.5px solid ${isPreSavePrompt ? 'var(--md-error)' : '#d97706'}`,
        background: isPreSavePrompt ? 'rgba(220, 38, 38, 0.08)' : 'rgba(217, 119, 6, 0.1)',
        color: 'var(--md-on-surface)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <Icon
          name={isPreSavePrompt ? 'warning' : 'sync_problem'}
          size={18}
          style={{ color: isPreSavePrompt ? 'var(--md-error)' : '#d97706', marginTop: 1, flexShrink: 0 }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>
            {isPreSavePrompt
              ? `${editorName} saved newer changes — confirm before overwriting`
              : `${editorName} updated this item while you were editing`}
          </div>
          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            Conflicting {conflicts.length === 1 ? 'field' : 'fields'}: <strong>{fieldLabels}</strong>.
            Your local edits were kept safe and not overwritten.
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button
          type="button"
          className="btn btn-tonal btn-sm"
          onClick={() => onResolve('use_theirs')}
        >
          <Icon name="cloud_download" size={15} />
          Load {editorName}&apos;s
        </button>

        {canKeepBoth && (
          <button
            type="button"
            className="btn btn-tonal btn-sm"
            onClick={() => onResolve('keep_both')}
          >
            <Icon name="merge" size={15} />
            Keep Both
          </button>
        )}

        <button
          type="button"
          className={isPreSavePrompt ? 'btn btn-filled btn-sm' : 'btn btn-outlined btn-sm'}
          onClick={() => onResolve('keep_mine')}
        >
          <Icon name="check" size={15} />
          {isPreSavePrompt ? 'Overwrite with Mine' : 'Keep Mine'}
        </button>

        {isPreSavePrompt && onDismissPreSave && (
          <button
            type="button"
            className="btn btn-text btn-sm"
            onClick={onDismissPreSave}
          >
            Back to Editing
          </button>
        )}
      </div>
    </div>
  );
};
