import React, { useEffect, useMemo, useState } from 'react';
import { useAppActions, useAppState } from '../data/store';
import { calculateDefaultBandwidth, COMPLEXITY_META } from '../lib/bandwidth';
import { PRIORITY_META, PRIORITY_ORDER } from '../lib/taskSorting';
import { ComplexityLevel, TaskPriority } from '../types/models';
import { useTodayDate } from '../lib/useTodayDate';
import { getTomorrowString } from '../lib/dateUtils';
import { resolveListDefaults } from '../lib/listDefaults';
import { ParsedTokenKind, parseNaturalTaskInput } from '../lib/naturalLanguage';
import { MemberPickerChips } from './MemberPickerChips';
import { Icon } from './Icon';

interface QuickAddBarProps {
  defaultListId?: string;
  defaultDate?: string | null;
  defaultSomeday?: boolean;
  placeholder?: string;
  onOpenFullEditor: (prefill: {
    title: string;
    durationMinutes: number | null;
    complexity: ComplexityLevel | null;
    priority?: TaskPriority;
    assigneeId: string;
    assigneeIds?: string[];
    listId?: string;
    scheduledDate?: string | null;
    scheduledTime?: string | null;
    tagIds?: string[];
    bandwidthOverridePct?: number | null;
    isSomeday?: boolean;
  }) => void;
}

const DURATION_CHIPS = [15, 30, 60, 120];
const COMPLEXITIES: ComplexityLevel[] = ['low', 'medium', 'high', 'draining'];

export const QuickAddBar: React.FC<QuickAddBarProps> = ({
  defaultListId,
  defaultDate,
  defaultSomeday = false,
  placeholder,
  onOpenFullEditor,
}) => {
  const { currentUser, allMembers, visibleLists, tags } = useAppState();
  const { createTask } = useAppActions();
  const liveToday = useTodayDate();
  const selectedList = useMemo(
    () => (defaultListId ? visibleLists.find((l) => l.id === defaultListId) : undefined),
    [defaultListId, visibleLists]
  );
  const listDefaults = useMemo(
    () =>
      resolveListDefaults(selectedList, {
        todayStr: liveToday,
        tomorrowStr: getTomorrowString(),
        currentUserUid: currentUser.uid,
        validMemberUids: allMembers.map((m) => m.uid),
        validTagIds: tags.map((t) => t.id),
      }),
    [selectedList, liveToday, currentUser.uid, allMembers, tags]
  );
  const resolvedDefaultDate =
    defaultDate !== undefined
      ? defaultDate
      : listDefaults.hasScheduleDefault
      ? listDefaults.isSomeday
        ? null
        : listDefaults.scheduledDate || null
      : liveToday;
  const resolvedDefaultSomeday =
    defaultSomeday || (defaultDate === undefined && listDefaults.hasScheduleDefault && listDefaults.isSomeday);
  const [rawText, setRawText] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [manualDuration, setManualDuration] = useState<number | null>(null);
  const [manualComplexity, setManualComplexity] = useState<ComplexityLevel | null | undefined>(
    undefined
  );
  const [manualPriority, setManualPriority] = useState<TaskPriority | null>(null);
  const [manualAssigneeIds, setManualAssigneeIds] = useState<string[] | null>(null);
  const [ignoredKinds, setIgnoredKinds] = useState<Set<ParsedTokenKind>>(new Set());

  useEffect(() => {
    setManualAssigneeIds(null);
  }, [currentUser.uid]);

  const parsed = useMemo(
    () =>
      parseNaturalTaskInput(rawText, {
        todayStr: liveToday,
        members: allMembers,
        tags,
        ignoredKinds,
      }),
    [rawText, liveToday, allMembers, tags, ignoredKinds]
  );

  const effectiveDuration = manualDuration ?? parsed.durationMinutes;
  const effectiveComplexity =
    manualComplexity !== undefined
      ? manualComplexity
      : parsed.complexity ?? (listDefaults.hasComplexityDefault ? listDefaults.complexity : null);
  const effectivePriority: TaskPriority = manualPriority ?? parsed.priority ?? 'none';
  const effectiveAssignees =
    manualAssigneeIds && manualAssigneeIds.length > 0
      ? manualAssigneeIds
      : [
          parsed.assigneeId ??
            (listDefaults.hasAssigneeDefault && listDefaults.assigneeId
              ? listDefaults.assigneeId
              : currentUser.uid),
        ];
  const effectiveSomeday =
    parsed.scheduledDate !== null ? false : parsed.isSomeday || resolvedDefaultSomeday;
  const effectiveDate = effectiveSomeday ? null : parsed.scheduledDate ?? resolvedDefaultDate;
  const effectiveTagIds = useMemo(
    () => Array.from(new Set([...listDefaults.tagIds, ...parsed.tagIds])),
    [listDefaults.tagIds, parsed.tagIds]
  );

  const previewPct =
    parsed.bandwidthOverridePct ??
    calculateDefaultBandwidth(effectiveDuration, effectiveComplexity, currentUser.bandwidth);

  const ignoreToken = (kind: ParsedTokenKind) => {
    setIgnoredKinds((prev) => new Set([...prev, kind]));
  };

  const resetQuickAdd = () => {
    setRawText('');
    setManualDuration(null);
    setManualComplexity(undefined);
    setManualPriority(null);
    setManualAssigneeIds(null);
    setIgnoredKinds(new Set());
    setExpanded(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) return;
    const sharedMeta = effectiveAssignees.length > 1 ? effectiveAssignees : undefined;
    for (const targetUid of effectiveAssignees) {
      createTask({
        title: parsed.cleanTitle || rawText.trim(),
        durationMinutes: effectiveDuration,
        complexity: effectiveComplexity,
        priority: effectivePriority,
        bandwidthOverridePct: parsed.bandwidthOverridePct,
        assigneeId: targetUid,
        sharedAssigneeIds: sharedMeta,
        listId: defaultListId,
        scheduledDate: effectiveDate,
        scheduledTime: effectiveSomeday ? null : parsed.scheduledTime,
        isSomeday: effectiveSomeday,
        tagIds: effectiveTagIds,
      });
    }
    resetQuickAdd();
  };

  return (
    <form className="quick-add-card" onSubmit={handleSubmit}>
      <div className="quick-add-row">
        <Icon name="add_circle" size={22} style={{ color: 'var(--md-primary)' }} />
        <input
          type="text"
          className="quick-add-input"
          placeholder={placeholder || 'Add a task… (e.g. Clean kitchen tomorrow 2pm 1h high)'}
          value={rawText}
          onFocus={(e) => {
            setExpanded(true);
            const el = e.currentTarget;
            window.setTimeout(() => {
              el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }, 260);
          }}
          onChange={(e) => {
            setRawText(e.target.value);
            if (!e.target.value.trim()) setIgnoredKinds(new Set());
          }}
        />
        <span
          className="bw-pill"
          title="Estimated Bandwidth %"
          style={{ fontSize: 12, padding: '3px 9px' }}
        >
          +{previewPct}%
        </span>
        <button
          type="submit"
          className="btn btn-filled btn-sm"
          disabled={!rawText.trim()}
          style={{ opacity: rawText.trim() ? 1 : 0.45 }}
        >
          Add
        </button>
      </div>

      {/* Live Smart-Parsed Token Preview Chips (1-tap × to ignore any token) */}
      {parsed.tokens.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            Detected:
          </span>
          {parsed.tokens.map((tok, idx) => (
            <span
              key={`${tok.kind}-${idx}`}
              className="meta-badge"
              style={{
                background: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                gap: 5,
                paddingRight: 4,
              }}
            >
              <Icon
                name={
                  tok.kind === 'date'
                    ? 'calendar_today'
                    : tok.kind === 'time'
                    ? 'schedule'
                    : tok.kind === 'duration'
                    ? 'hourglass_top'
                    : tok.kind === 'complexity'
                    ? 'bolt'
                    : tok.kind === 'priority'
                    ? 'flag'
                    : tok.kind === 'assignee'
                    ? 'person'
                    : tok.kind === 'tag'
                    ? 'label'
                    : 'speed'
                }
                size={12}
              />
              {tok.label}
              <button
                type="button"
                onClick={() => ignoreToken(tok.kind)}
                title={`Keep "${tok.raw}" as plain title text`}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  padding: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </span>
          ))}
        </div>
      )}

      {expanded && (
        <div className="quick-add-controls">
          <button
            type="button"
            className={`chip ${effectiveDuration === 5 && effectiveComplexity === 'low' ? 'selected' : ''}`}
            onClick={() => {
              if (effectiveDuration === 5 && effectiveComplexity === 'low') {
                setManualDuration(null);
                setManualComplexity(null);
              } else {
                setManualDuration(5);
                setManualComplexity('low');
              }
            }}
            title="Quick 5-minute low-effort task (e.g. phone call)"
          >
            <Icon name="bolt" size={14} />
            Quick (5m)
          </button>

          <span style={{ width: 1, height: 18, background: 'var(--md-outline-variant)', margin: '0 2px' }} />

          {DURATION_CHIPS.map((mins) => (
            <button
              key={mins}
              type="button"
              className={`chip ${effectiveDuration === mins ? 'selected' : ''}`}
              onClick={() => setManualDuration(effectiveDuration === mins ? null : mins)}
            >
              <Icon name="schedule" size={14} />
              {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
            </button>
          ))}

          <span style={{ width: 1, height: 18, background: 'var(--md-outline-variant)', margin: '0 2px' }} />

          {COMPLEXITIES.map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`chip ${effectiveComplexity === lvl ? 'selected' : ''}`}
              onClick={() => setManualComplexity(effectiveComplexity === lvl ? null : lvl)}
              title={COMPLEXITY_META[lvl].description}
            >
              {COMPLEXITY_META[lvl].shortLabel}
            </button>
          ))}

          <span style={{ width: 1, height: 18, background: 'var(--md-outline-variant)', margin: '0 2px' }} />

          <select
            className="m3-select"
            aria-label="Priority"
            value={effectivePriority}
            onChange={(e) => setManualPriority(e.target.value as TaskPriority)}
            style={{
              width: 'auto',
              padding: '4px 8px',
              fontSize: 12,
              borderRadius: 9999,
              ...(effectivePriority !== 'none'
                ? { color: PRIORITY_META[effectivePriority].color, fontWeight: 700 }
                : {}),
            }}
          >
            {PRIORITY_ORDER.map((lvl) => (
              <option key={lvl} value={lvl}>
                Priority: {PRIORITY_META[lvl].label}
              </option>
            ))}
          </select>

          {allMembers.length > 1 && (
            <>
              <span style={{ width: 1, height: 18, background: 'var(--md-outline-variant)', margin: '0 2px' }} />
              <MemberPickerChips
                members={allMembers}
                currentUserUid={currentUser.uid}
                selectedUids={effectiveAssignees}
                onChange={setManualAssigneeIds}
                compact
              />
            </>
          )}

          <button
            type="button"
            className="btn btn-text btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => {
              const prefill = {
                title: parsed.cleanTitle || rawText,
                durationMinutes: effectiveDuration,
                complexity: effectiveComplexity,
                priority: effectivePriority,
                assigneeId: effectiveAssignees[0],
                assigneeIds: effectiveAssignees,
                listId: defaultListId,
                scheduledDate: effectiveDate,
                scheduledTime: parsed.scheduledTime,
                tagIds: effectiveTagIds,
                bandwidthOverridePct: parsed.bandwidthOverridePct,
                isSomeday: effectiveSomeday,
              };
              resetQuickAdd();
              onOpenFullEditor(prefill);
            }}
          >
            <Icon name="open_in_full" size={15} />
            More options
          </button>
        </div>
      )}
    </form>
  );
};
