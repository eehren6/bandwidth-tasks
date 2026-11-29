import React, { useMemo, useState } from 'react';
import { ActiveNavView, Note, Task } from '../types/models';
import { useAppStore } from '../data/store';
import { getEffectiveTaskBandwidth } from '../lib/bandwidth';
import { formatFriendlyDate } from '../lib/dateUtils';
import { Icon } from './Icon';

interface GlobalSearchModalProps {
  onClose: () => void;
  onSelectTask: (task: Task) => void;
  onSelectNote: (note: Note) => void;
  onSelectView: (view: ActiveNavView) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  onClose,
  onSelectTask,
  onSelectNote,
  onSelectView,
}) => {
  const { currentUser, visibleTasks, visibleNotes, visibleLists, tags } = useAppStore();
  const [queryText, setQueryText] = useState('');

  const q = queryText.trim().toLowerCase();

  const matchingLists = useMemo(() => {
    if (!q) return visibleLists.slice(0, 4);
    return visibleLists.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        (l.description || '').toLowerCase().includes(q)
    );
  }, [visibleLists, q]);

  const matchingTasks = useMemo(() => {
    if (!q) return visibleTasks.filter((t) => t.status === 'todo').slice(0, 6);
    return visibleTasks
      .filter((t) => {
        const tagNames = tags
          .filter((tg) => t.tagIds.includes(tg.id))
          .map((tg) => tg.name.toLowerCase());
        return (
          t.title.toLowerCase().includes(q) ||
          t.notes.toLowerCase().includes(q) ||
          t.subtasks.some((s) => s.title.toLowerCase().includes(q)) ||
          tagNames.some((n) => n.includes(q))
        );
      })
      .slice(0, 12);
  }, [visibleTasks, tags, q]);

  const matchingNotes = useMemo(() => {
    if (!q) return visibleNotes.slice(0, 4);
    return visibleNotes
      .filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.checklist.some((c) => c.text.toLowerCase().includes(q)) ||
          n.customFields.some(
            (f) => f.label.toLowerCase().includes(q) || (!f.masked && f.value.toLowerCase().includes(q))
          )
      )
      .slice(0, 8);
  }, [visibleNotes, q]);

  const totalMatches = matchingLists.length + matchingTasks.length + matchingNotes.length;

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog-surface"
        style={{ maxWidth: 600, maxHeight: '82vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '14px 18px',
            borderBottom: '1px solid var(--md-outline-variant)',
          }}
        >
          <Icon name="search" size={22} style={{ color: 'var(--md-primary)' }} />
          <input
            type="text"
            placeholder="Search tasks, notes, checklists, lists, or tags…"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            autoFocus
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              outline: 'none',
              fontSize: 15,
            }}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search">
            <Icon name="close" />
          </button>
        </div>

        <div className="dialog-body" style={{ gap: 14 }}>
          {totalMatches === 0 && (
            <div style={{ textAlign: 'center', padding: 28, color: 'var(--md-on-surface-variant)' }}>
              No tasks, notes, or lists match &ldquo;{queryText}&rdquo;.
            </div>
          )}

          {matchingTasks.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                Tasks ({matchingTasks.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {matchingTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="nav-item"
                    style={{ borderRadius: 12, justifyContent: 'space-between' }}
                    onClick={() => {
                      onSelectTask(t);
                      onClose();
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <Icon
                        name={t.status === 'done' ? 'check_circle' : 'radio_button_unchecked'}
                        size={18}
                        style={{
                          color: t.status === 'done' ? 'var(--md-success)' : 'var(--md-primary)',
                        }}
                      />
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          textDecoration: t.status === 'done' ? 'line-through' : 'none',
                        }}
                      >
                        {t.title}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {t.scheduledDate && (
                        <span className="meta-badge">{formatFriendlyDate(t.scheduledDate)}</span>
                      )}
                      <span className="bw-pill" style={{ fontSize: 11, padding: '2px 8px' }}>
                        {getEffectiveTaskBandwidth(t, currentUser.bandwidth)}%
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchingNotes.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                Notes ({matchingNotes.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {matchingNotes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="nav-item"
                    style={{ borderRadius: 12 }}
                    onClick={() => {
                      onSelectNote(n);
                      onClose();
                    }}
                  >
                    <Icon name="sticky_note_2" size={18} style={{ color: 'var(--md-tertiary)' }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {n.title}
                    </span>
                    {n.isPrivate && <Icon name="lock" size={14} style={{ marginLeft: 'auto' }} />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchingLists.length > 0 && (
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                Lists ({matchingLists.length})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {matchingLists.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className="chip"
                    onClick={() => {
                      onSelectView({ type: 'list', listId: l.id });
                      onClose();
                    }}
                  >
                    <Icon name={l.icon} size={15} style={{ color: l.color }} />
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
