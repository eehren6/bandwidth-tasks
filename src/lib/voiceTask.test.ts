import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VOICE_SAVE_MODE,
  interpretVoiceTranscript,
  normalizeVoiceSaveMode,
} from './voiceTask';

describe('voiceTask', () => {
  describe('normalizeVoiceSaveMode', () => {
    it('accepts valid modes and falls back to keyword for unknown values', () => {
      expect(normalizeVoiceSaveMode('review')).toBe('review');
      expect(normalizeVoiceSaveMode('keyword')).toBe('keyword');
      expect(normalizeVoiceSaveMode('auto')).toBe('auto');
      expect(normalizeVoiceSaveMode('invalid')).toBe(DEFAULT_VOICE_SAVE_MODE);
      expect(normalizeVoiceSaveMode(null)).toBe(DEFAULT_VOICE_SAVE_MODE);
      expect(normalizeVoiceSaveMode(undefined)).toBe(DEFAULT_VOICE_SAVE_MODE);
    });
  });

  describe('interpretVoiceTranscript', () => {
    it('handles empty or whitespace-only transcripts safely in all modes', () => {
      expect(interpretVoiceTranscript('', 'auto')).toEqual({
        cleanedText: '',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
      expect(interpretVoiceTranscript('   ', 'keyword')).toEqual({
        cleanedText: '',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
      expect(interpretVoiceTranscript('\n\t ', 'review')).toEqual({
        cleanedText: '',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
    });

    it('never auto-saves in review mode even if ending with save', () => {
      expect(interpretVoiceTranscript('Buy milk tomorrow 15m save', 'review')).toEqual({
        cleanedText: 'Buy milk tomorrow 15m save',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
    });

    it('always auto-saves in auto mode without stripping trailing save', () => {
      expect(interpretVoiceTranscript('Remember to save', 'auto')).toEqual({
        cleanedText: 'Remember to save',
        shouldAutoSave: true,
        triggeredByKeyword: false,
      });
    });

    it('detects trailing "save" keyword with optional punctuation in keyword mode', () => {
      expect(interpretVoiceTranscript('Buy milk tomorrow 15m save', 'keyword')).toEqual({
        cleanedText: 'Buy milk tomorrow 15m',
        shouldAutoSave: true,
        triggeredByKeyword: true,
      });
      expect(interpretVoiceTranscript('Call dentist Friday, Save.', 'keyword')).toEqual({
        cleanedText: 'Call dentist Friday',
        shouldAutoSave: true,
        triggeredByKeyword: true,
      });
      expect(interpretVoiceTranscript('Take out trash - SAVE!', 'keyword')).toEqual({
        cleanedText: 'Take out trash',
        shouldAutoSave: true,
        triggeredByKeyword: true,
      });
    });

    it('does not trigger keyword auto-save when "save" is not a trailing standalone word', () => {
      expect(interpretVoiceTranscript('Save money for vacation', 'keyword')).toEqual({
        cleanedText: 'Save money for vacation',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
      expect(interpretVoiceTranscript('Check autosave', 'keyword')).toEqual({
        cleanedText: 'Check autosave',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
      expect(interpretVoiceTranscript('Buy milk tomorrow 15m', 'keyword')).toEqual({
        cleanedText: 'Buy milk tomorrow 15m',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
    });

    it('refuses to auto-save an empty task if the user only says "save"', () => {
      expect(interpretVoiceTranscript('save', 'keyword')).toEqual({
        cleanedText: '',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
      expect(interpretVoiceTranscript('Save.', 'keyword')).toEqual({
        cleanedText: '',
        shouldAutoSave: false,
        triggeredByKeyword: false,
      });
    });
  });
});
