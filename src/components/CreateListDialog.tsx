import React, { useState } from 'react';
import { ListGroupMode, ListSortMode, TaskList } from '../types/models';
import { useAppStore } from '../data/store';
import { Icon } from './Icon';

interface CreateListDialogProps {
  onClose: () => void;
  onCreated: (list: TaskList) => void;
}

const LIST_ICONS = [
  'checklist',
  'home',
  'shopping_cart',
  'receipt_long',
  'work',
  'fitness_center',
  'flight',
  'pets',
  'auto_awesome',
  'restaurant',
  'build',
  'school',
  'favorite',
  'directions_car',
  'savings',
  'lock',
];

const LIST_COLORS = [
  '#1a73e8',
  '#006a6a',
  '#1e6e3e',
  '#6750a4',
  '#b3472a',
  '#9c3b65',
  '#8d6000',
  '#3b5ba9',
];

export const CreateListDialog: React.FC<CreateListDialogProps> = ({ onClose, onCreated }) => {
  const { currentUser, createList } = useAppStore();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('checklist');
  const [color, setColor] = useState('#1a73e8');
  const [isPrivate, setIsPrivate] = useState(false);
  const [defaultSort, setDefaultSort] = useState<ListSortMode>('bandwidth_desc');
  const [defaultGroup, setDefaultGroup] = useState<ListGroupMode>('none');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const created = createList({
      name: name.trim(),
      description: description.trim() || undefined,
      icon,
      color,
      isPrivate,
      defaultSort,
      defaultGroup,
    });
    onCreated(created);
    onClose();
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog-surface"
        style={{ maxWidth: 520 }}
        onClick={(e) => e.stopPropagation()}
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
            <label className="field-label">List Name</label>
            <input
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
            <label className="field-label">Description (optional)</label>
            <input
              type="text"
              className="m3-input"
              placeholder="Short note about what belongs here…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label className="field-label">Accent Color</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {LIST_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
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
            <label className="field-label">Icon</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {LIST_ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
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
              <label className="field-label">Default Sort</label>
              <select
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
              <label className="field-label">Default Grouping</label>
              <select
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
              aria-checked={isPrivate}
              className={`m3-switch ${isPrivate ? 'on' : ''}`}
              onClick={() => setIsPrivate((v) => !v)}
            >
              <span className="m3-switch-thumb" />
            </button>
          </div>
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
      </form>
    </div>
  );
};
