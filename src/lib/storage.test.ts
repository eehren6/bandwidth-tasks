import { describe, expect, it } from 'vitest';
import {
  formatFileSize,
  getFileIconName,
  getSafeAttachmentHref,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
  validateAttachmentFile,
} from './storage';
import { normalizeNote, normalizeNoteList } from './normalize';

describe('validateAttachmentFile', () => {
  it('accepts PDFs, docs, and images up to 10 MB', () => {
    expect(
      validateAttachmentFile({ name: 'lease.pdf', size: 2 * 1024 * 1024, type: 'application/pdf' })
    ).toEqual({ ok: true });
    expect(
      validateAttachmentFile({ name: 'budget.xlsx', size: MAX_ATTACHMENT_BYTES, type: '' })
    ).toEqual({ ok: true });
    expect(
      validateAttachmentFile({ name: 'receipt.jpg', size: 150000, type: 'image/jpeg' })
    ).toEqual({ ok: true });
  });

  it('rejects empty files and files over 10 MB', () => {
    expect(
      validateAttachmentFile({ name: 'empty.pdf', size: 0, type: 'application/pdf' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({
        name: 'huge.pdf',
        size: MAX_ATTACHMENT_BYTES + 1,
        type: 'application/pdf',
      }).ok
    ).toBe(false);
  });

  it('rejects HTML, SVG, XML, JS, and executable files by MIME or extension', () => {
    expect(
      validateAttachmentFile({ name: 'xss.html', size: 512, type: 'text/html' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({ name: 'icon.svg', size: 512, type: 'image/svg+xml' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({ name: 'feed.xml', size: 512, type: 'application/xml' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({ name: 'script.js', size: 512, type: 'text/ecmascript' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({ name: 'payload.exe', size: 512, type: 'application/octet-stream' }).ok
    ).toBe(false);
    expect(
      validateAttachmentFile({ name: 'script.sh', size: 512, type: '' }).ok
    ).toBe(false);
  });

  it('validates attachment href schemes safely', () => {
    expect(getSafeAttachmentHref('https://firebasestorage.googleapis.com/v0/b/x/o/doc.pdf')).toBe(
      'https://firebasestorage.googleapis.com/v0/b/x/o/doc.pdf'
    );
    expect(getSafeAttachmentHref('data:application/pdf;base64,JVBERi0=')).toBe(
      'data:application/pdf;base64,JVBERi0='
    );
    expect(getSafeAttachmentHref('javascript:alert(1)')).toBeNull();
    expect(getSafeAttachmentHref('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(getSafeAttachmentHref('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
  });
});

describe('attachment helpers & NoteList normalization', () => {
  it('formats sizes, detects image vs file attachments, and picks file icons', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(4096)).toBe('4 KB');
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');

    expect(isImageAttachment({ mimeType: 'image/jpeg' })).toBe(true);
    expect(isImageAttachment({ mimeType: 'application/pdf', kind: 'file' })).toBe(false);

    expect(getFileIconName('application/pdf', 'doc.pdf')).toBe('picture_as_pdf');
    expect(getFileIconName('text/csv', 'export.csv')).toBe('table_chart');
    expect(getFileIconName('application/zip', 'archive.zip')).toBe('folder_zip');
  });

  it('normalizes NoteList and Note.noteListId safely', () => {
    const nl = normalizeNoteList({ name: 'Tax Docs', isFavorite: true }, 'nlist-1');
    expect(nl.id).toBe('nlist-1');
    expect(nl.name).toBe('Tax Docs');
    expect(nl.isFavorite).toBe(true);
    expect(nl.isPrivate).toBe(false);

    const n = normalizeNote({ title: '2026 W2', noteListId: 'nlist-1' }, 'note-9');
    expect(n.noteListId).toBe('nlist-1');

    const uncat = normalizeNote({ title: 'Loose note' }, 'note-10');
    expect(uncat.noteListId).toBeNull();
  });
});
