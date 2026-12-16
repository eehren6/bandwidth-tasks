import React, { useMemo, useState } from 'react';
import { Note, NoteCustomField, NoteList } from '../types/models';
import { useAppStore } from '../data/store';
import { maskPhoneNumber, toTelHref } from '../lib/phoneUtils';
import { openExternalUrl } from '../lib/androidBridge';
import {
  formatFileSize,
  getFileIconName,
  getSafeAttachmentHref,
  isImageAttachment,
  openNoteAttachment,
} from '../lib/storage';
import { resolveIsDark } from '../lib/theme';
import { NoteEditorDialog } from './NoteEditorDialog';
import { NoteListDialog } from './NoteListDialog';
import { Icon } from './Icon';
import { ImageLightbox } from './ModalDialog';

export const NotesView: React.FC = () => {
  const {
    currentUser,
    visibleNotes,
    visibleNoteLists,
    allMembers,
    tags,
    toggleNoteChecklistItem,
    updateNote,
    pushToast,
  } = useAppStore();

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'pinned' | 'private'>('all');
  const [selectedListId, setSelectedListId] = useState<string>('all');
  const [listDialogTarget, setListDialogTarget] = useState<NoteList | 'new' | null>(null);
  const [editorNote, setEditorNote] = useState<Note | null | 'new'>(null);
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);

  const visibleNoteListMap = useMemo(
    () => new Map(visibleNoteLists.map((l) => [l.id, l])),
    [visibleNoteLists]
  );

  const activeSelectedListId =
    selectedListId !== 'all' &&
    selectedListId !== 'uncategorized' &&
    !visibleNoteListMap.has(selectedListId)
      ? 'all'
      : selectedListId;

  const listCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let uncategorized = 0;
    for (const n of visibleNotes) {
      if (n.noteListId && visibleNoteListMap.has(n.noteListId)) {
        counts.set(n.noteListId, (counts.get(n.noteListId) || 0) + 1);
      } else {
        uncategorized += 1;
      }
    }
    return { counts, uncategorized };
  }, [visibleNotes, visibleNoteListMap]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleNotes.filter((n) => {
      if (activeSelectedListId === 'uncategorized') {
        if (n.noteListId && visibleNoteListMap.has(n.noteListId)) return false;
      } else if (activeSelectedListId !== 'all') {
        if (n.noteListId !== activeSelectedListId) return false;
      }
      if (filterMode === 'pinned' && !n.pinned) return false;
      if (filterMode === 'private' && !n.isPrivate) return false;
      if (!q) return true;
      const inTitle = n.title.toLowerCase().includes(q);
      const inBody = n.content.toLowerCase().includes(q);
      const inCheck = n.checklist.some((c) => c.text.toLowerCase().includes(q));
      const inAttachments = n.attachments.some((a) => a.name.toLowerCase().includes(q));
      const inFields = n.customFields.some(
        (f) => f.label.toLowerCase().includes(q) || (!f.masked && f.value.toLowerCase().includes(q))
      );
      return inTitle || inBody || inCheck || inAttachments || inFields;
    });
  }, [visibleNotes, search, filterMode, activeSelectedListId, visibleNoteListMap]);

  const toggleReveal = (fieldId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRevealedFields((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  const copyField = (field: NoteCustomField, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(field.value);
    pushToast(`Copied ${field.label}`);
  };

  const renderCustomField = (field: NoteCustomField) => {
    const isRevealed = Boolean(revealedFields[field.id]);
    const shouldMask = Boolean(field.masked) && !isRevealed;

    const displayedValue = shouldMask
      ? field.type === 'phone'
        ? maskPhoneNumber(field.value)
        : '••••••••'
      : field.value;

    return (
      <div
        key={field.id}
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 10px',
          borderRadius: 10,
          background: 'var(--md-surface-container-lowest)',
          border: '1px solid var(--md-outline-variant)',
          fontSize: 12.5,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            {field.label}
          </div>
          <div
            style={{
              fontWeight: 600,
              fontFamily: field.type === 'phone' || field.type === 'secret' ? 'monospace' : 'inherit',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {displayedValue}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {field.masked && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={(e) => toggleReveal(field.id, e)}
              aria-label={isRevealed ? 'Hide value' : 'Reveal value'}
              title={isRevealed ? 'Hide value' : 'Reveal value'}
            >
              <Icon name={isRevealed ? 'visibility_off' : 'visibility'} size={16} />
            </button>
          )}

          {field.type === 'phone' && (
            <a
              href={toTelHref(field.value)}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openExternalUrl(toTelHref(field.value));
              }}
              className="btn btn-tonal btn-sm"
              style={{ textDecoration: 'none', padding: '4px 10px', fontSize: 11.5 }}
              title={`Call ${field.label}`}
            >
              <Icon name="call" size={14} />
              Call
            </a>
          )}

          {field.type === 'url' && (
            <a
              href={field.value.startsWith('http') ? field.value : `https://${field.value}`}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openExternalUrl(field.value.startsWith('http') ? field.value : `https://${field.value}`);
              }}
              className="icon-btn"
              style={{ width: 28, height: 28, textDecoration: 'none' }}
              aria-label={`Open link ${field.label}`}
              title="Open link"
            >
              <Icon name="open_in_new" size={16} />
            </a>
          )}

          {field.type === 'email' && (
            <a
              href={`mailto:${field.value}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openExternalUrl(`mailto:${field.value}`);
              }}
              className="icon-btn"
              style={{ width: 28, height: 28, textDecoration: 'none' }}
              aria-label={`Send email to ${field.label}`}
              title="Send email"
            >
              <Icon name="mail" size={16} />
            </a>
          )}

          {field.type === 'address' && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(field.value)}`}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openExternalUrl(
                  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(field.value)}`
                );
              }}
              className="icon-btn"
              style={{ width: 28, height: 28, textDecoration: 'none' }}
              aria-label={`Open ${field.label} in Google Maps`}
              title="Open in Google Maps"
            >
              <Icon name="map" size={16} />
            </a>
          )}

          {(field.type === 'secret' || field.type === 'text') && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={(e) => copyField(field, e)}
              aria-label={`Copy ${field.label}`}
              title="Copy"
            >
              <Icon name="content_copy" size={15} />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="content-container">
      {/* Top Toolbar */}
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
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: 1,
            minWidth: 220,
            padding: '8px 14px',
            borderRadius: 9999,
            background: 'var(--md-surface-container-lowest)',
            border: '1px solid var(--md-outline-variant)',
          }}
        >
          <Icon name="search" size={18} style={{ color: 'var(--md-on-surface-variant)' }} />
          <input
            type="text"
            aria-label="Search notes, lists, contacts"
            placeholder="Search notes, lists, contacts…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ border: 'none', background: 'transparent', outline: 'none', flex: 1, fontSize: 13.5 }}
          />
          {search && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              aria-label="Clear search"
              onClick={() => setSearch('')}
            >
              <Icon name="close" size={15} />
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(['all', 'pinned', 'private'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`chip ${filterMode === m ? 'selected' : ''}`}
              onClick={() => setFilterMode(m)}
            >
              {m === 'all' ? 'All' : m === 'pinned' ? 'Pinned' : 'Private'}
            </button>
          ))}
          <button type="button" className="btn btn-filled btn-sm" onClick={() => setEditorNote('new')}>
            <Icon name="add" size={16} />
            New Note
          </button>
        </div>
      </div>

      {/* Dedicated Note Lists / Folders Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
        }}
        role="region"
        aria-label="Note Lists"
      >
        <button
          type="button"
          className={`chip ${activeSelectedListId === 'all' ? 'selected' : ''}`}
          aria-pressed={activeSelectedListId === 'all'}
          onClick={() => setSelectedListId('all')}
        >
          <Icon name="sticky_note_2" size={15} />
          All Notes ({visibleNotes.length})
        </button>

        {visibleNoteLists.map((nl) => {
          const isSelected = activeSelectedListId === nl.id;
          const count = listCounts.counts.get(nl.id) || 0;
          return (
            <div key={nl.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                className={`chip ${isSelected ? 'selected' : ''}`}
                aria-pressed={isSelected}
                style={
                  isSelected
                    ? { background: `${nl.color}20`, color: nl.color, borderColor: `${nl.color}66` }
                    : undefined
                }
                onClick={() => setSelectedListId(nl.id)}
                title={nl.description || nl.name}
              >
                <Icon name={nl.icon} size={15} style={{ color: nl.color }} />
                <span>{nl.name}</span>
                {nl.isFavorite && (
                  <Icon name="star" size={13} filled style={{ color: '#d97706' }} />
                )}
                {nl.isPrivate && <Icon name="lock" size={12} />}
                <span style={{ opacity: 0.72, fontSize: 11.5 }}>({count})</span>
              </button>
              {isSelected && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  aria-label={`Edit note list ${nl.name}`}
                  title={`Edit "${nl.name}"`}
                  onClick={() => setListDialogTarget(nl)}
                >
                  <Icon name="edit" size={15} />
                </button>
              )}
            </div>
          );
        })}

        {visibleNoteLists.length > 0 && (
          <button
            type="button"
            className={`chip ${activeSelectedListId === 'uncategorized' ? 'selected' : ''}`}
            aria-pressed={activeSelectedListId === 'uncategorized'}
            onClick={() => setSelectedListId('uncategorized')}
          >
            <Icon name="folder_off" size={15} />
            Uncategorized ({listCounts.uncategorized})
          </button>
        )}

        <button
          type="button"
          className="chip"
          style={{ borderStyle: 'dashed' }}
          onClick={() => setListDialogTarget('new')}
        >
          <Icon name="create_new_folder" size={15} />
          New List
        </button>
      </div>

      {/* Masonry-like Responsive Grid */}
      {filteredNotes.length === 0 ? (
        <div className="m3-card" style={{ textAlign: 'center', padding: 36 }}>
          <Icon name="sticky_note_2" size={40} style={{ color: 'var(--md-primary)', marginBottom: 8 }} />
          <div style={{ fontWeight: 700, fontSize: 16 }}>No notes match yet</div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            Jot down reference info, checklists, images, or masked phone numbers & codes.
          </div>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
            gap: 14,
            alignItems: 'start',
          }}
        >
          {filteredNotes.map((note) => {
            const noteTags = tags.filter((t) => note.tagIds.includes(t.id));
            const noteList = note.noteListId ? visibleNoteListMap.get(note.noteListId) : undefined;
            const imageAttachments = note.attachments.filter((a) => isImageAttachment(a));
            const fileAttachments = note.attachments.filter((a) => !isImageAttachment(a));
            const isDark = resolveIsDark(currentUser.theme.mode);
            const cardBg = note.color && !isDark ? note.color : 'var(--md-surface-container-lowest)';

            return (
              <article
                key={note.id}
                role="button"
                tabIndex={0}
                aria-label={`Edit note: ${note.title}`}
                onClick={() => setEditorNote(note)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setEditorNote(note);
                  }
                }}
                className="m3-card elevated"
                style={{
                  background: cardBg,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  borderLeft: note.color && isDark ? `4px solid ${note.color}` : undefined,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <h3 style={{ fontSize: 15.5, fontWeight: 700 }}>{note.title}</h3>
                    {activeSelectedListId === 'all' && noteList && (
                      <span
                        className="meta-badge"
                        style={{
                          background: `${noteList.color}18`,
                          color: noteList.color,
                          border: `1px solid ${noteList.color}40`,
                        }}
                      >
                        <Icon name={noteList.icon} size={11} />
                        {noteList.name}
                      </span>
                    )}
                    {note.isPrivate && (
                      <span className="meta-badge private">
                        <Icon name="lock" size={11} />
                        Private
                      </span>
                    )}
                    {!note.isPrivate && note.assignedUserIds && note.assignedUserIds.length > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        {note.assignedUserIds.map((uid) => {
                          const member = allMembers.find((m) => m.uid === uid);
                          if (!member) return null;
                          return (
                            <span
                              key={uid}
                              className="avatar-circle sm"
                              style={{
                                width: 20,
                                height: 20,
                                fontSize: 9.5,
                                background: member.avatarColor,
                              }}
                              title={`Assigned to ${member.displayName}`}
                            >
                              {member.initials}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      updateNote(note.id, { pinned: !note.pinned });
                    }}
                    aria-label={note.pinned ? 'Unpin note' : 'Pin note to top'}
                    title={note.pinned ? 'Unpin' : 'Pin to top'}
                  >
                    <Icon
                      name="push_pin"
                      size={16}
                      filled={note.pinned}
                      style={{ color: note.pinned ? 'var(--md-primary)' : undefined }}
                    />
                  </button>
                </div>

                {note.content && (
                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: 'var(--md-on-surface-variant)',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {note.content}
                  </p>
                )}

                {/* Image thumbnails */}
                {imageAttachments.length > 0 && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns:
                        imageAttachments.length === 1 ? '1fr' : 'repeat(2, 1fr)',
                      gap: 6,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {imageAttachments.map((att) => (
                      <img
                        key={att.id}
                        src={att.dataUrl}
                        alt={att.name}
                        onClick={() => setLightboxImage({ src: att.dataUrl, name: att.name })}
                        style={{
                          width: '100%',
                          height: imageAttachments.length === 1 ? 150 : 96,
                          objectFit: 'cover',
                          borderRadius: 10,
                          border: '1px solid var(--md-outline-variant)',
                        }}
                      />
                    ))}
                  </div>
                )}

                {/* General File Attachments (PDFs, docs, etc.) — click to open */}
                {fileAttachments.length > 0 && (
                  <div
                    style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {fileAttachments.map((att) => (
                      <a
                        key={att.id}
                        href={getSafeAttachmentHref(att.dataUrl) ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void openNoteAttachment(att);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 10,
                          background: 'var(--md-surface-container-lowest)',
                          border: '1px solid var(--md-outline-variant)',
                          textDecoration: 'none',
                          color: 'var(--md-on-surface)',
                          fontSize: 12.5,
                        }}
                        title={`Open ${att.name}`}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 7,
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          <Icon
                            name={getFileIconName(att.mimeType, att.name)}
                            size={16}
                            style={{ color: 'var(--md-primary)', flexShrink: 0 }}
                          />
                          <span
                            style={{
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {att.name}
                          </span>
                        </span>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 11,
                            color: 'var(--md-on-surface-variant)',
                            flexShrink: 0,
                          }}
                        >
                          {att.sizeBytes ? formatFileSize(att.sizeBytes) : ''}
                          <Icon name="open_in_new" size={13} />
                        </span>
                      </a>
                    ))}
                  </div>
                )}

                {/* Interactive Checklist */}
                {note.checklist.length > 0 && (
                  <div
                    style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {note.checklist.map((item) => (
                      <label
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 13,
                          cursor: 'pointer',
                          textDecoration: item.done ? 'line-through' : 'none',
                          color: item.done ? 'var(--md-on-surface-variant)' : 'var(--md-on-surface)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={item.done}
                          onChange={() => toggleNoteChecklistItem(note.id, item.id)}
                        />
                        {item.text}
                      </label>
                    ))}
                  </div>
                )}

                {/* Smart Custom Fields */}
                {note.customFields.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {note.customFields.map(renderCustomField)}
                  </div>
                )}

                {noteTags.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                    {noteTags.map((tag) => (
                      <span
                        key={tag.id}
                        className="meta-badge"
                        style={{
                          border: `1px solid ${tag.color}55`,
                          color: tag.color,
                          background: `${tag.color}14`,
                        }}
                      >
                        #{tag.name}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Editor Dialog */}
      {editorNote !== null && (
        <NoteEditorDialog
          existingNote={editorNote === 'new' ? null : editorNote}
          prefill={
            editorNote === 'new' &&
            activeSelectedListId !== 'all' &&
            activeSelectedListId !== 'uncategorized'
              ? { noteListId: activeSelectedListId }
              : undefined
          }
          onClose={() => setEditorNote(null)}
        />
      )}

      {/* Create / Edit Note List Dialog */}
      {listDialogTarget !== null && (
        <NoteListDialog
          existingList={listDialogTarget === 'new' ? null : listDialogTarget}
          onClose={() => setListDialogTarget(null)}
          onSaved={(savedId) => setSelectedListId(savedId)}
          onDeleted={(deletedId) => {
            if (activeSelectedListId === deletedId) setSelectedListId('all');
          }}
        />
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.name}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
};
