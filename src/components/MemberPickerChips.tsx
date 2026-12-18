import React from 'react';
import { UserProfile } from '../types/models';
import { Icon } from './Icon';

interface MemberPickerChipsProps {
  members: UserProfile[];
  currentUserUid: string;
  selectedUids: string[];
  onChange: (nextUids: string[]) => void;
  disabled?: boolean;
  compact?: boolean;
  /** When false (default for tasks), prevents deselecting the last remaining member */
  allowEmpty?: boolean;
  /** When false, tapping another member switches selection instead of adding to it */
  multiSelect?: boolean;
}

export const MemberPickerChips: React.FC<MemberPickerChipsProps> = ({
  members,
  currentUserUid,
  selectedUids,
  onChange,
  disabled = false,
  compact = false,
  allowEmpty = false,
  multiSelect = true,
}) => {
  const toggleMember = (uid: string) => {
    if (disabled) return;
    const isSelected = selectedUids.includes(uid);
    if (!multiSelect) {
      if (isSelected) {
        if (allowEmpty) onChange([]);
      } else {
        onChange([uid]);
      }
      return;
    }
    if (isSelected) {
      const next = selectedUids.filter((id) => id !== uid);
      if (!allowEmpty && next.length === 0) return;
      onChange(next);
    } else {
      onChange([...selectedUids, uid]);
    }
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {members.map((m) => {
        const selected = selectedUids.includes(m.uid);
        const firstName = m.displayName.split(' ')[0] || m.displayName;
        const label = m.uid === currentUserUid ? `${firstName} (Me)` : firstName;
        return (
          <button
            key={m.uid}
            type="button"
            disabled={disabled}
            onClick={() => toggleMember(m.uid)}
            className={`chip ${selected ? 'selected' : ''}`}
            style={{
              padding: compact ? '3px 9px 3px 4px' : '5px 11px 5px 5px',
              gap: 6,
              fontSize: compact ? 12 : 12.5,
              opacity: disabled ? 0.55 : 1,
              borderColor: selected ? 'var(--md-primary)' : undefined,
            }}
            title={`${m.displayName} (${m.email})`}
          >
            <span
              className="avatar-circle sm"
              style={{
                width: compact ? 20 : 22,
                height: compact ? 20 : 22,
                fontSize: compact ? 10 : 10.5,
                background: m.avatarColor,
                flexShrink: 0,
              }}
            >
              {m.initials}
            </span>
            <span>{label}</span>
            {selected && <Icon name="check" size={14} />}
          </button>
        );
      })}
    </div>
  );
};
