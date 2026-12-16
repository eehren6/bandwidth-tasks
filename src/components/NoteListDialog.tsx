import React, { useState } from 'react';
import { NoteList } from '../types/models';
import { useAppStore } from '../data/store';
import { LIST_COLORS, LIST_ICONS } from '../lib/listPalette';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';

interface NoteListDialogProps {
  existingList?: NoteList | null;
  onClose: () => void;
  onSaved?: (listId: string) => void;
  onDeleted?: (listId: string) => void;
}

export const NoteListDialog: React.FC<NoteListDialogProps> = ({
  existingList,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const { currentUser, createNoteList, updateNoteList, deleteNoteList } = useAppStore();
  const [name, setName] = useState(existingList?.name ?? '');
  const [description, setDescription] = useState(existingList?.description ?? '');
  const [icon, setIcon] = useState(existingList?.icon ?? 'folder');
  const [color, setColor] = useState(existingList?.color ?? '#1a73e8');
  const [isPrivate, setIsPrivate] = useState(existingList?.isPrivate ?? false);
  const [isFavorite, setIsFavorite] = useState(Boolean(existingList?.isFavorite));

  const isOwner = !existingList || existingList.ownerId === currentUser.uid;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (existingList) {
      updateNoteList(existingList.id, {
        name: name.trim(),
        description: description.trim() || undefined,
        icon,
        color,
        isPrivate: isOwner ? isPrivate : existingList.isPrivate,
        isFavorite,
      });
      onSaved?.(existingList.id);
    } else {
      const created = createNoteList({
        name: name.trim(),
        description: description.trim() || undefined,
        icon,
        color,
        isPrivate,
        isFavorite,
      });
      onSaved?.(created.id);
    }
    onClose();
  };

  const handleDelete = () => {
    if (!existingList) return;
    if (
      !window.confirm(
        `Delete note list "${existingList.name}"? Notes inside it will be kept under Uncategorized.`
      )
    ) {
      return;
    }
    deleteNoteList(existingList.id);
    onDeleted?.(existingList.id);
    onClose();
  };

  return (
    <ModalDialog
      as="form"
      onClose={onClose}
      ariaLabel={existingList ? 'Edit Note List' : 'Create Note List'}
      surfaceStyle={{ maxWidth: 500 }}
      onSubmit={handleSubmit}
    >
      <div className="dialog-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: `${color}20`,
              color,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name={icon} size={20} filled />
          </span>
          <h2 style={{ fontSize: 18 }}>{existingList ? 'Edit Note List' : 'Create Note List'}</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      <div className="dialog-body">
        <div className="field-group">
          <label className="field-label" htmlFor="note-list-name">
            Note List Name
          </label>
          <input
            id="note-list-name"
            type="text"
            className="m3-input"
            placeholder="e.g. Home Reference, Recipes, Travel Docs"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            required
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="note-list-desc">
            Description (optional)
          </label>
          <input
            id="note-list-desc"
            type="text"
            className="m3-input"
            placeholder="Short note about what belongs here…"
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="field-group">
          <span className="field-label">Accent Color</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {LIST_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Select color ${hex}`}
                aria-pressed={color === hex}
                onClick={() => setColor(hex)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: hex,
                  border:
                    color === hex ? '3px solid var(--md-on-surface)' : '2px solid transparent',
                }}
              />
            ))}
          </div>
        </div>

        <div className="field-group">
          <span className="field-label">Icon</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {LIST_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                aria-label={`Select icon ${ic}`}
                aria-pressed={icon === ic}
                className={`chip ${icon === ic ? 'selected' : ''}`}
                onClick={() => setIcon(ic)}
              >
                <Icon name={ic} size={18} />
              </button>
            ))}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--md-surface-container)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon
              name="star"
              size={18}
              filled={isFavorite}
              style={{ color: isFavorite ? '#d97706' : undefined }}
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Favorite Note List</div>
              <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                Pin this list to the front of your Notes folders
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Favorite Note List"
            aria-checked={isFavorite}
            className={`m3-switch ${isFavorite ? 'on' : ''}`}
            onClick={() => setIsFavorite((v) => !v)}
          >
            <span className="m3-switch-thumb" />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--md-surface-container)',
            opacity: isOwner ? 1 : 0.6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="lock" size={18} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Private Note List</div>
              <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                {isOwner
                  ? `Only visible to ${currentUser.displayName}`
                  : 'Only the creator can change list privacy'}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Private Note List"
            aria-checked={isPrivate}
            disabled={!isOwner}
            className={`m3-switch ${isPrivate ? 'on' : ''}`}
            onClick={() => {
              if (isOwner) setIsPrivate((v) => !v);
            }}
          >
            <span className="m3-switch-thumb" />
          </button>
        </div>
      </div>

      <div className="dialog-footer">
        <div>
          {existingList && (
            <button type="button" className="btn btn-danger-text btn-sm" onClick={handleDelete}>
              <Icon name="delete" size={16} />
              Delete List
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-filled">
            {existingList ? 'Save Changes' : 'Create Note List'}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
