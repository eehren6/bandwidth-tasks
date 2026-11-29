import React, { useState } from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { getEffectiveTaskBandwidth } from '../lib/bandwidth';
import { formatFriendlyDate } from '../lib/dateUtils';
import { Icon } from './Icon';

interface PendingAssignmentsBannerProps {
  onEditTask?: (task: Task) => void;
}

export const PendingAssignmentsBanner: React.FC<PendingAssignmentsBannerProps> = ({ onEditTask }) => {
  const {
    currentUser,
    allMembers,
    pendingAssignedTasks,
    declinedAssignedTasks,
    acceptAssignedTask,
    declineAssignedTask,
    reclaimDeclinedTask,
    deleteTask,
  } = useAppStore();

  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [watcherByTaskId, setWatcherByTaskId] = useState<Record<string, boolean>>({});

  if (pendingAssignedTasks.length === 0 && declinedAssignedTasks.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {pendingAssignedTasks.length > 0 && (
        <section
          className="m3-card elevated"
          style={{
            borderColor: 'var(--md-primary)',
            background: 'var(--md-primary-container)',
            color: 'var(--md-on-primary-container)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14.5 }}>
          <Icon name="assignment_ind" size={20} filled />
          <span>
            Incoming Assigned {pendingAssignedTasks.length === 1 ? 'Task' : `Tasks (${pendingAssignedTasks.length})`}
          </span>
        </div>
        <span style={{ fontSize: 12, opacity: 0.85 }}>Accept to add to your Bandwidth</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {pendingAssignedTasks.map((task) => {
          const sender = allMembers.find((m) => m.uid === (task.assignedByUid || task.ownerId));
          const pct = getEffectiveTaskBandwidth(task, currentUser.bandwidth);
          const isDeclining = decliningId === task.id;

          return (
            <div
              key={task.id}
              style={{
                padding: '10px 12px',
                borderRadius: 14,
                background: 'var(--md-surface-container-lowest)',
                color: 'var(--md-on-surface)',
                border: '1px solid var(--md-outline-variant)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{ minWidth: 0, flex: 1, cursor: onEditTask ? 'pointer' : 'default' }}
                  onClick={() => onEditTask?.(task)}
                >
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{task.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                    From <strong>{sender?.displayName || 'Workspace member'}</strong>
                    {task.scheduledDate ? ` · ${formatFriendlyDate(task.scheduledDate)}` : ''} ·{' '}
                    <strong>{pct}%</strong>
                  </div>
                </div>

                {!isDeclining && (
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-filled btn-sm"
                      onClick={() => acceptAssignedTask(task.id, Boolean(watcherByTaskId[task.id]))}
                    >
                      <Icon name="check" size={15} />
                      Accept
                    </button>
                    <button
                      type="button"
                      className="btn btn-outlined btn-sm"
                      onClick={() => {
                        setDecliningId(task.id);
                        setDeclineReason('');
                      }}
                    >
                      Decline
                    </button>
                  </div>
                )}
              </div>

              {!isDeclining && (
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    fontSize: 12.5,
                    color: 'var(--md-on-surface-variant)',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(watcherByTaskId[task.id])}
                    onChange={(e) =>
                      setWatcherByTaskId((prev) => ({ ...prev, [task.id]: e.target.checked }))
                    }
                  />
                  <Icon name="visibility" size={14} style={{ color: 'var(--md-primary)' }} />
                  <span>
                    Keep <strong>{sender?.displayName?.split(' ')[0] || 'assigner'}</strong> as watcher (notify when completed)
                  </span>
                </label>
              )}

              {isDeclining && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    declineAssignedTask(task.id, declineReason);
                    setDecliningId(null);
                    setDeclineReason('');
                  }}
                  style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
                >
                  <input
                    type="text"
                    className="m3-input"
                    style={{ flex: 1, minWidth: 160, padding: '6px 10px', fontSize: 12.5 }}
                    placeholder="Optional note (e.g., Full today, can you take it?)"
                    value={declineReason}
                    onChange={(e) => setDeclineReason(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="btn btn-danger-text btn-sm" style={{ fontWeight: 700 }}>
                    Confirm Decline
                  </button>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setDecliningId(null)}
                  >
                    Cancel
                  </button>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
      )}

      {declinedAssignedTasks.length > 0 && (
        <section
          className="m3-card elevated"
          style={{
            borderColor: 'var(--md-error)',
            background: 'var(--md-error-container)',
            color: 'var(--md-on-error-container)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14.5 }}>
              <Icon name="person_off" size={20} />
              <span>
                Declined {declinedAssignedTasks.length === 1 ? 'Assignment' : `Assignments (${declinedAssignedTasks.length})`}
              </span>
            </div>
            <span style={{ fontSize: 12, opacity: 0.9 }}>Returned to you — decide what to do next</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {declinedAssignedTasks.map((task) => {
              const decliner = allMembers.find((m) => m.uid === task.declinedByUid);
              const pct = getEffectiveTaskBandwidth(task, currentUser.bandwidth);
              return (
                <div
                  key={task.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'var(--md-surface-container-lowest)',
                    color: 'var(--md-on-surface)',
                    border: '1px solid var(--md-outline-variant)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{task.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                      Declined by <strong>{decliner?.displayName || 'teammate'}</strong>
                      {task.scheduledDate ? ` · ${formatFriendlyDate(task.scheduledDate)}` : ''} ·{' '}
                      <strong>{pct}%</strong>
                    </div>
                    {task.declineReason && (
                      <div
                        style={{
                          fontSize: 12.5,
                          marginTop: 5,
                          padding: '5px 9px',
                          borderRadius: 8,
                          background: 'var(--md-surface-container)',
                          color: 'var(--md-on-surface)',
                          fontStyle: 'italic',
                        }}
                      >
                        "{task.declineReason}"
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-filled btn-sm"
                      onClick={() => reclaimDeclinedTask(task.id)}
                    >
                      <Icon name="person_check" size={15} />
                      Take It Myself
                    </button>
                    {onEditTask && (
                      <button
                        type="button"
                        className="btn btn-outlined btn-sm"
                        onClick={() => onEditTask(task)}
                      >
                        <Icon name="edit" size={15} />
                        Reassign / Edit
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-danger-text btn-sm"
                      onClick={() => deleteTask(task.id)}
                    >
                      <Icon name="delete" size={15} />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
