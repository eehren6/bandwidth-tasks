import React from 'react';
import {
  ComplexityLevel,
  ListDefaultScheduleMode,
  Tag,
  TaskListDefaults,
  UserProfile,
} from '../types/models';
import { COMPLEXITY_META } from '../lib/bandwidth';
import { LIST_DEFAULT_SCHEDULE_OPTIONS, normalizeTaskListDefaults } from '../lib/listDefaults';
import { Icon } from './Icon';

interface ListDefaultsFieldsProps {
  value: TaskListDefaults | undefined;
  onChange: (next: TaskListDefaults | undefined) => void;
  isPrivate: boolean;
  currentUser: UserProfile;
  allMembers: UserProfile[];
  tags: Tag[];
  idPrefix: string;
}

const COMPLEXITIES: ComplexityLevel[] = ['low', 'medium', 'high', 'draining'];

export const ListDefaultsFields: React.FC<ListDefaultsFieldsProps> = ({
  value,
  onChange,
  isPrivate,
  currentUser,
  allMembers,
  tags,
  idPrefix,
}) => {
  const current = value || {};
  const selectedTagIds = current.tagIds || [];

  const update = (patch: Partial<TaskListDefaults>) => {
    const merged: TaskListDefaults = { ...current, ...patch };
    onChange(normalizeTaskListDefaults(merged));
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 12,
        borderRadius: 12,
        background: 'var(--md-surface-container)',
        border: '1px solid var(--md-outline-variant)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="tune" size={17} style={{ color: 'var(--md-primary)' }} />
        <div>
          <div style={{ fontWeight: 700, fontSize: 13 }}>Default New Task Settings</div>
          <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
            Optional defaults automatically applied when creating new tasks in this list
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 10 }}>
        <div className="field-group">
          <label className="field-label" htmlFor={`${idPrefix}-default-complexity`}>
            Default Difficulty
          </label>
          <select
            id={`${idPrefix}-default-complexity`}
            className="m3-select"
            value={current.complexity ?? ''}
            onChange={(e) =>
              update({
                complexity: e.target.value ? (e.target.value as ComplexityLevel) : null,
              })
            }
          >
            <option value="">None (use app default)</option>
            {COMPLEXITIES.map((lvl) => (
              <option key={lvl} value={lvl}>
                {COMPLEXITY_META[lvl].label}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor={`${idPrefix}-default-schedule`}>
            Default Scheduled Date
          </label>
          <select
            id={`${idPrefix}-default-schedule`}
            className="m3-select"
            value={current.scheduledDateMode ?? ''}
            onChange={(e) =>
              update({
                scheduledDateMode: e.target.value
                  ? (e.target.value as ListDefaultScheduleMode)
                  : undefined,
              })
            }
          >
            {LIST_DEFAULT_SCHEDULE_OPTIONS.map((opt) => (
              <option key={opt.value || 'app-default'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor={`${idPrefix}-default-assignee`}>
          Default Assignee
        </label>
        <select
          id={`${idPrefix}-default-assignee`}
          className="m3-select"
          disabled={isPrivate}
          value={isPrivate ? currentUser.uid : current.assigneeId ?? ''}
          onChange={(e) =>
            update({
              assigneeId: e.target.value ? e.target.value : null,
            })
          }
        >
          <option value="">Task Creator (default)</option>
          {allMembers.map((m) => (
            <option key={m.uid} value={m.uid}>
              {m.displayName}
              {m.uid === currentUser.uid ? ' (You)' : ''}
            </option>
          ))}
        </select>
        {isPrivate && (
          <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            Private lists always assign tasks to {currentUser.displayName}.
          </div>
        )}
      </div>

      <div className="field-group">
        <span className="field-label">Default Tags</span>
        {tags.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
            No tags created yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {tags.map((tag) => {
              const selected = selectedTagIds.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  className={`chip ${selected ? 'selected' : ''}`}
                  aria-pressed={selected}
                  style={selected ? { background: `${tag.color}22`, color: tag.color } : undefined}
                  onClick={() => {
                    const nextTags = selected
                      ? selectedTagIds.filter((id) => id !== tag.id)
                      : [...selectedTagIds, tag.id];
                    update({ tagIds: nextTags });
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: tag.color,
                    }}
                  />
                  {tag.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
