import { describe, expect, it } from 'vitest';

import { buildSessionModelChangeEvent, readSessionModelChangeV1 } from './sessionModelChange.js';
import { TranscriptRawRecordV1Schema } from './sessionMessages/transcriptRawRecordV1.js';

const CHANGE = {
  fromModelId: 'claude-opus-4-8',
  fromLabel: 'Opus 4.8',
  toModelId: 'claude-fable-5',
  toLabel: 'Fable 5',
} as const;

describe('session model change event', () => {
  it('survives the stored transcript record and stays readable prose for older readers', () => {
    const event = buildSessionModelChangeEvent(CHANGE);
    const record = TranscriptRawRecordV1Schema.parse({
      role: 'agent',
      content: { type: 'event', id: 'event-1', data: event },
    }) as { content: { data: { type: string; message: string } } };

    expect(record.content.data).toMatchObject({ type: 'message', message: 'Model changed to Fable 5' });
    expect(readSessionModelChangeV1(record.content.data)).toEqual({ v: 1, ...CHANGE });
  });

  it('keeps a row with a malformed sidecar as an ordinary message', () => {
    const event = { type: 'message', message: 'Model changed to Fable 5', sessionModelChangeV1: { v: 1, toLabel: 'Fable 5' } };
    expect(TranscriptRawRecordV1Schema.safeParse({
      role: 'agent',
      content: { type: 'event', id: 'event-1', data: event },
    }).success).toBe(true);
    expect(readSessionModelChangeV1(event)).toBeNull();
    expect(readSessionModelChangeV1({ type: 'message', message: 'hello' })).toBeNull();
    expect(readSessionModelChangeV1({ ...buildSessionModelChangeEvent(CHANGE), type: 'ready' })).toBeNull();
  });
});
