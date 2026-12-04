import React from 'react';
import { NoteAttachment } from '../types/models';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';

export interface ParsedShareContent {
  title: string;
  notes: string;
  attachments: NoteAttachment[];
}

interface ShareIntakeDialogProps {
  shared: ParsedShareContent;
  onSaveAsTask: () => void;
  onSaveAsNote: () => void;
  onClose: () => void;
}

export const ShareIntakeDialog: React.FC<ShareIntakeDialogProps> = ({
  shared,
  onSaveAsTask,
  onSaveAsNote,
  onClose,
}) => {
  const previewText = shared.notes.trim();
  const imageCount = shared.attachments.length;

  return (
    <ModalDialog
      onClose={onClose}
      ariaLabel="Save shared content"
      surfaceStyle={{ maxWidth: 440 }}
    >
      <div className="dialog-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="ios_share" size={20} style={{ color: 'var(--md-primary)' }} />
          <h3 style={{ fontSize: 17 }}>Save Shared Content</h3>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Cancel share import"
        >
          <Icon name="close" />
        </button>
      </div>

      <div className="dialog-body" style={{ gap: 14 }}>
        <div
          className="m3-card"
          style={{
            padding: 12,
            background: 'var(--md-surface-container-low)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 14.5, overflowWrap: 'break-word' }}>
            {shared.title || 'Shared Item'}
          </div>
          {previewText && (
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--md-on-surface-variant)',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
                maxHeight: 110,
                overflowY: 'auto',
              }}
            >
              {previewText}
            </div>
          )}
          {imageCount > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              {shared.attachments.slice(0, 4).map((att) => (
                <img
                  key={att.id}
                  src={att.dataUrl}
                  alt={att.name}
                  style={{
                    width: 48,
                    height: 48,
                    objectFit: 'cover',
                    borderRadius: 8,
                    border: '1px solid var(--md-outline-variant)',
                  }}
                />
              ))}
              <span className="meta-badge">
                <Icon name="image" size={13} />
                {imageCount} {imageCount === 1 ? 'image' : 'images'}
              </span>
            </div>
          )}
        </div>

        <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
          Choose where you&apos;d like to save this:
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <button
            type="button"
            className="btn btn-filled"
            style={{ justifyContent: 'center', padding: '12px 14px', flexDirection: 'column', gap: 6, height: 'auto' }}
            onClick={onSaveAsTask}
          >
            <Icon name="add_task" size={22} />
            <span>New Task</span>
          </button>

          <button
            type="button"
            className="btn btn-tonal"
            style={{ justifyContent: 'center', padding: '12px 14px', flexDirection: 'column', gap: 6, height: 'auto' }}
            onClick={onSaveAsNote}
          >
            <Icon name="note_add" size={22} />
            <span>New Note</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
