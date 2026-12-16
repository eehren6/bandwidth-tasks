export type VoiceSaveMode = 'review' | 'keyword' | 'auto';

export const DEFAULT_VOICE_SAVE_MODE: VoiceSaveMode = 'keyword';

export interface VoiceTranscriptDecision {
  /** Cleaned transcript ready for natural-language task parsing. */
  cleanedText: string;
  /** Whether Bandwidth should auto-save the parsed task and close back to the previous screen. */
  shouldAutoSave: boolean;
  /** True when auto-save was triggered by a trailing "save" keyword. */
  triggeredByKeyword: boolean;
}

const TRAILING_SAVE_KEYWORD_RE = /(?:^|[\s,.\-\u2013\u2014;:]+)save[.!?,;:\s]*$/i;

export function normalizeVoiceSaveMode(value: unknown): VoiceSaveMode {
  if (value === 'review' || value === 'keyword' || value === 'auto') {
    return value;
  }
  return DEFAULT_VOICE_SAVE_MODE;
}

/**
 * Interprets a spoken transcript from Android Voice Capture according to the user's
 * chosen VoiceSaveMode:
 * - 'review': Always open the Quick-Add editor pre-filled with the parsed task.
 * - 'keyword': If the transcript ends with the standalone word "save" (with optional
 *   punctuation), strip it and auto-save; otherwise open the editor for review.
 * - 'auto': Always auto-save the parsed task immediately.
 */
export function interpretVoiceTranscript(
  rawTranscript: string,
  mode: VoiceSaveMode
): VoiceTranscriptDecision {
  const normalized = (rawTranscript || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return { cleanedText: '', shouldAutoSave: false, triggeredByKeyword: false };
  }

  if (mode === 'auto') {
    return { cleanedText: normalized, shouldAutoSave: true, triggeredByKeyword: false };
  }

  if (mode === 'review') {
    return { cleanedText: normalized, shouldAutoSave: false, triggeredByKeyword: false };
  }

  // mode === 'keyword'
  if (TRAILING_SAVE_KEYWORD_RE.test(normalized)) {
    const stripped = normalized.replace(TRAILING_SAVE_KEYWORD_RE, '').trim();
    if (!stripped) {
      // User only said "save" with no task content; never auto-save an empty task.
      return { cleanedText: '', shouldAutoSave: false, triggeredByKeyword: false };
    }
    return { cleanedText: stripped, shouldAutoSave: true, triggeredByKeyword: true };
  }

  return { cleanedText: normalized, shouldAutoSave: false, triggeredByKeyword: false };
}
