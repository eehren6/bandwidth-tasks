/**
 * Lightweight module-level registry tracking which existing Note or Task
 * dialogs are currently open on this client.
 *
 * Used by live alert effects and foreground FCM handlers to suppress duplicate
 * notifications when the user is already viewing the updated item in real time.
 */
const openEditorKeys = new Set<string>();

export function makeEditorKey(kind: 'note' | 'task', id: string): string {
  return `${kind}:${id}`;
}

export function registerOpenEditor(kind: 'note' | 'task', id: string): () => void {
  const key = makeEditorKey(kind, id);
  openEditorKeys.add(key);
  return () => {
    openEditorKeys.delete(key);
  };
}

export function isEditorOpen(kind: 'note' | 'task', id: string): boolean {
  return openEditorKeys.has(makeEditorKey(kind, id));
}
