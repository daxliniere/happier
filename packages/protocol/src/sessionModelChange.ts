import { z } from 'zod';
import { lazySchema } from './lazySchema.js';

/**
 * The notice that a Session started using another model of the SAME Agent.
 *
 * Like the Agent-transition divider, it rides the shipped `type:'message'`
 * passthrough arm as a nested sidecar rather than adding an `AgentEventSchema`
 * variant: that union is closed at the discriminator, so a released reader would
 * drop an unknown `type`. An older reader shows the prose instead.
 */
export const SESSION_MODEL_CHANGE_SIDECAR_KEY = 'sessionModelChangeV1';

export const SessionModelChangeV1Schema = lazySchema(() => z.object({
  v: z.literal(1),
  fromModelId: z.string().trim().min(1),
  /** Display names as the Agent reported them; the id when it reported none. */
  fromLabel: z.string().trim().min(1),
  toModelId: z.string().trim().min(1),
  toLabel: z.string().trim().min(1),
}));
export type SessionModelChangeV1 = z.infer<typeof SessionModelChangeV1Schema>;

export type SessionModelChangeEvent = {
  type: 'message';
  message: string;
  [SESSION_MODEL_CHANGE_SIDECAR_KEY]: SessionModelChangeV1;
};

export function buildSessionModelChangeEvent(change: Readonly<Omit<SessionModelChangeV1, 'v'>>): SessionModelChangeEvent {
  return {
    type: 'message',
    message: `Model changed to ${change.toLabel}`,
    [SESSION_MODEL_CHANGE_SIDECAR_KEY]: { v: 1, ...change },
  };
}

/** Reads the sidecar off an agent-event payload; `null` leaves the row an ordinary message. */
export function readSessionModelChangeV1(event: unknown): SessionModelChangeV1 | null {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const record = event as Record<string, unknown>;
  if (record.type !== 'message') return null;
  const parsed = SessionModelChangeV1Schema.safeParse(record[SESSION_MODEL_CHANGE_SIDECAR_KEY]);
  return parsed.success ? parsed.data : null;
}
