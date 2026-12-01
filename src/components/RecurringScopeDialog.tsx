import React from 'react';
import { RecurrenceEditScope } from '../types/models';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';

interface RecurringScopeDialogProps {
  mode: 'edit' | 'delete';
  taskTitle: string;
  onSelect: (scope: RecurrenceEditScope) => void;
  onCancel: () => void;
}

interface ScopeOption {
  scope: RecurrenceEditScope;
  icon: string;
  label: string;
  description: string;
  danger?: boolean;
}

export const RecurringScopeDialog: React.FC<RecurringScopeDialogProps> = ({
  mode,
  taskTitle,
  onSelect,
  onCancel,
}) => {
  const isDelete = mode === 'delete';

  const options: ScopeOption[] = isDelete
    ? [
        {
          scope: 'this',
          icon: 'event_busy',
          label: 'This task only',
          description: 'Remove only this occurrence and keep future repeats scheduled.',
        },
        {
          scope: 'following',
          icon: 'upcoming',
          label: 'This and all following tasks',
          description: 'Delete this occurrence and stop future repeats while keeping past history.',
        },
        {
          scope: 'all',
          icon: 'delete_sweep',
          label: 'All instances of the task',
          description: 'Delete every occurrence in this repeating series, including past history.',
          danger: true,
        },
      ]
    : [
        {
          scope: 'this',
          icon: 'edit_calendar',
          label: 'This task only',
          description: 'Apply changes only to this occurrence and keep the repeating schedule unchanged.',
        },
        {
          scope: 'following',
          icon: 'update',
          label: 'This and all following tasks',
          description: 'Update this occurrence and future repeats while keeping past history as-is.',
        },
        {
          scope: 'all',
          icon: 'repeat',
          label: 'All instances of the task',
          description: 'Update past, current, and future occurrences in this repeating series.',
        },
      ];

  return (
    <ModalDialog
      onClose={onCancel}
      ariaLabel={isDelete ? 'Delete repeating task' : 'Edit repeating task'}
      surfaceStyle={{ maxWidth: 440 }}
      backdropStyle={{ zIndex: 1300 }}
    >
      <div className="dialog-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <Icon
            name={isDelete ? 'delete' : 'repeat'}
            size={20}
            style={{ color: isDelete ? 'var(--md-error)' : 'var(--md-primary)', flexShrink: 0 }}
          />
          <h2 style={{ fontSize: 17, margin: 0 }}>
            {isDelete ? 'Delete repeating task' : 'Edit repeating task'}
          </h2>
        </div>
        <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      <div className="dialog-body" style={{ gap: 10 }}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
          {isDelete
            ? `Choose which occurrences of "${taskTitle}" to delete:`
            : `Choose which occurrences of "${taskTitle}" should receive these changes:`}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {options.map((opt) => (
            <button
              key={opt.scope}
              type="button"
              onClick={() => onSelect(opt.scope)}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                textAlign: 'left',
                padding: '12px 14px',
                borderRadius: 14,
                border: `1px solid ${opt.danger ? 'var(--md-error)' : 'var(--md-outline-variant)'}`,
                background: opt.danger
                  ? 'var(--md-error-container)'
                  : 'var(--md-surface-container-low)',
                color: opt.danger ? 'var(--md-on-error-container)' : 'var(--md-on-surface)',
                cursor: 'pointer',
                width: '100%',
              }}
            >
              <Icon
                name={opt.icon}
                size={20}
                style={{
                  marginTop: 1,
                  flexShrink: 0,
                  color: opt.danger ? 'var(--md-error)' : 'var(--md-primary)',
                }}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{opt.label}</span>
                <span
                  style={{
                    fontSize: 12,
                    lineHeight: 1.35,
                    color: opt.danger
                      ? 'var(--md-on-error-container)'
                      : 'var(--md-on-surface-variant)',
                  }}
                >
                  {opt.description}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="dialog-footer" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-text" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </ModalDialog>
  );
};
