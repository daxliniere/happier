import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { logger } from '@/ui/logger';

const marker = join(homedir(), '.local/state/happier-devin-permission-trace');
const known = new Set(['approved', 'approved_for_session', 'approved_execpolicy_amendment', 'denied', 'abort',
  'allow_once', 'allow_session', 'allow_always', 'reject_once', 'reject_always', 'switch_bypass',
  'allow_server_session', 'allow_server_always', 'cancelled', 'default', 'ask', 'plan', 'normal', 'smart',
  'accept-edits', 'dangerous', 'bypass', 'safe-yolo', 'read-only', 'yolo']);

export function traceDevinPermission(provider: string | undefined, id: string, phase: string,
  fields: Record<string, unknown>, rule?: unknown): void {
  if (provider !== 'devin') return;
  try {
    const age = Date.now() - statSync(marker).mtimeMs;
    if (age < 0 || age > 7 * 86400000) return;
    const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);
    const safeFields = Object.fromEntries(Object.entries(fields).map(([key, value]) =>
      [key, typeof value === 'boolean' || typeof value === 'string' && known.has(value) ? value : 'unknown']));
    logger.infoFile('[Devin permission trace]', {
      request: digest(id), phase, ...safeFields, ...(typeof rule === 'string' ? { rule: digest(rule) } : {}),
    });
  } catch {
    // Optional diagnostics must never interrupt a permission response.
  }
}
