import React, { useState } from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface TagsViewProps {
  initialTagId?: string;
  onEditTask: (task: Task) => void;
}

const TAG_PALETTE = ['#1a73e8', '#137333', '#b06000', '#7b1fa2', '#d93025', '#006a6a', '#3b5ba9'];

export const TagsView: React.FC<TagsViewProps> = ({ initialTagId, onEditTask }) => {
  const { tags, visibleTasks, createTag, deleteTag } = useAppStore();
  const [selectedTagId, setSelectedTagId] = useState<string | null>(initialTagId ?? null);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(TAG_PALETTE[0]);

  const filteredTasks = visibleTasks.filter((t) =>
    selectedTagId ? t.tagIds.includes(selectedTagId) : t.tagIds.length > 0
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = createTag(newName.trim(), newColor);
    setSelectedTagId(created.id);
    setNewName('');
  };

  return (
    <div className="content-container">
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Customizable Tags</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
            Filter shared and private tasks across all lists by custom labels.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className={`chip ${selectedTagId === null ? 'selected' : ''}`}
            onClick={() => setSelectedTagId(null)}
          >
            All Tagged ({visibleTasks.filter((t) => t.tagIds.length > 0).length})
          </button>

          {tags.map((tag) => {
            const count = visibleTasks.filter((t) => t.tagIds.includes(tag.id)).length;
            const active = selectedTagId === tag.id;
            return (
              <div key={tag.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button
                  type="button"
                  className={`chip ${active ? 'selected' : ''}`}
                  style={
                    active
                      ? { background: `${tag.color}22`, color: tag.color, borderColor: tag.color }
                      : undefined
                  }
                  onClick={() => setSelectedTagId(active ? null : tag.id)}
                >
                  <span
                    style={{ width: 8, height: 8, borderRadius: '50%', background: tag.color }}
                  />
                  #{tag.name} ({count})
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 24, height: 24 }}
                  onClick={() => {
                    if (selectedTagId === tag.id) setSelectedTagId(null);
                    deleteTag(tag.id);
                  }}
                  aria-label={`Delete tag ${tag.name}`}
                  title={`Delete tag ${tag.name}`}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleCreate} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            className="m3-input"
            style={{ maxWidth: 240 }}
            placeholder="New tag name (e.g. Errands, Energy Boost)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            {TAG_PALETTE.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setNewColor(hex)}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  background: hex,
                  border: newColor === hex ? '3px solid var(--md-on-surface)' : '2px solid transparent',
                }}
              />
            ))}
          </div>
          <button type="submit" className="btn btn-filled btn-sm">
            Create Tag
          </button>
        </form>
      </section>

      <section>
        <div className="section-header">
          <h3 className="section-title">
            <Icon name="label" size={19} style={{ color: 'var(--md-primary)' }} />
            Matching Tasks ({filteredTasks.length})
          </h3>
        </div>
        {filteredTasks.length === 0 ? (
          <div className="m3-card" style={{ textAlign: 'center', padding: 28 }}>
            No tasks have this tag yet.
          </div>
        ) : (
          <div className="task-list-stack">
            {filteredTasks.map((t) => (
              <TaskCard key={t.id} task={t} onEdit={onEditTask} showDateBadge />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
