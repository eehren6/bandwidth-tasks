import React, { useState } from 'react';
import { ListGroupMode, ListSortMode, TaskList, TaskListDefaults } from '../types/models';
import { useAppStore } from '../data/store';
import { LIST_COLORS, LIST_ICONS } from '../lib/listPalette';
import { normalizeTaskListDefaults } from '../lib/listDefaults';
import { Icon } from './Icon';
import { ListDefaultsFields } from './ListDefaultsFields';
import { ModalDialog } from './ModalDialog';

interface CreateListDialogProps {
  onClose: () => void;
  onCreated: (list: TaskList) => void;
}

export const CreateListDialog: React.FC<CreateListDialogProps> = ({ onClose, onCreated }) => {
  const { currentUser, allMembers, tags, createList } = useAppStore();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('checklist');
  const [color, setColor] = useState('#1a73e8');
  const [isPrivate, setIsPrivate] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [defaultSort, setDefaultSort] = useState<ListSortMode>('bandwidth_desc');
  const [defaultGroup, setDefaultGroup] = useState<ListGroupMode>('none');
  const [defaults, setDefaults] = useState<TaskListDefaults | undefined>(undefined);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const cleanedDefaults = normalizeTaskListDefaults(
      isPrivate && defaults?.assigneeId
        ? { ...defaults, assigneeId: currentUser.uid }
        : defaults
    );
    const created = createList({
      name: name.trim(),
      description: description.trim() || undefined,
      icon,
      color,
      isPrivate,
      isFavorite,
      defaultSort,
      defaultGroup,
      ...(cleanedDefaults ? { defaults: cleanedDefaults } : {}),
    });
    onCreated(created);
    onClose();
  };

  return (
    <ModalDialog
      as="form"
      onClose={onClose}
      ariaLabel="Create Custom List"
      surfaceStyle={{ maxWidth: 520 }}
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
          <h2 style={{ fontSize: 18 }}>Create Custom List</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      <div className="dialog-body">
        <div className="field-group">
          <label className="field-label" htmlFor="create-list-name">
            List Name
          </label>
          <input
            id="create-list-name"
            type="text"
            className="m3-input"
            placeholder="e.g. Weekend Projects, Travel Prep, Car Maintenance"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            required
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="create-list-desc">
            Description (optional)
          </label>
          <input
            id="create-list-desc"
            type="text"
            className="m3-input"
            placeholder="Short note about what belongs here…"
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
                  border: color === hex ? '3px solid var(--md-on-surface)' : '2px solid transparent',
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

        <div className="grid-2">
          <div className="field-group">
            <label className="field-label" htmlFor="create-list-sort">
              Default Sort
            </label>
            <select
              id="create-list-sort"
              className="m3-select"
              value={defaultSort}
              onChange={(e) => setDefaultSort(e.target.value as ListSortMode)}
            >
              <option value="bandwidth_desc">Highest Bandwidth</option>
              <option value="time_asc">Schedule / Due Date</option>
              <option value="created_desc">Newest First</option>
              <option value="title_asc">Alphabetical (A–Z)</option>
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="create-list-group">
              Default Grouping
            </label>
            <select
              id="create-list-group"
              className="m3-select"
              value={defaultGroup}
              onChange={(e) => setDefaultGroup(e.target.value as ListGroupMode)}
            >
              <option value="none">No Grouping</option>
              <option value="assignee">By Person</option>
              <option value="complexity">By Complexity</option>
              <option value="tag">By Tag</option>
            </select>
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
            <Icon name="star" size={18} filled={isFavorite} style={{ color: isFavorite ? '#d97706' : undefined }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Favorite List</div>
              <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                Pin this list to the top of your lists
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Favorite List"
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
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="lock" size={18} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Private List</div>
              <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                Only visible to {currentUser.displayName}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Private List"
            aria-checked={isPrivate}
            className={`m3-switch ${isPrivate ? 'on' : ''}`}
            onClick={() => setIsPrivate((v) => !v)}
          >
            <span className="m3-switch-thumb" />
          </button>
        </div>

        <ListDefaultsFields
          value={defaults}
          onChange={setDefaults}
          isPrivate={isPrivate}
          currentUser={currentUser}
          allMembers={allMembers}
          tags={tags}
          idPrefix="create-list"
        />
      </div>

      <div className="dialog-footer">
        <div />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-filled">
            Create List
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
