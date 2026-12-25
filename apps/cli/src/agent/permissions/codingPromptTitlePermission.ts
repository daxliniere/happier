import {
  getSessionTitleFromMetadata,
  resolveCodingPromptSessionTitleInstructionModeV1,
} from '@happier-dev/protocol';
import { isChangeTitleToolLikeName } from '@happier-dev/protocol/tools/v2';

function readActionId(input: unknown): string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return '';
  const raw = (input as Record<string, unknown>).actionId;
  return typeof raw === 'string' ? raw.trim() : '';
}

function isTitleActionExecute(toolName: string, input: unknown): boolean {
  const lower = toolName.toLowerCase();
  return lower.includes('action_execute') && readActionId(input) === 'session.title.set';
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readTitle(input: unknown): string | null {
  const title = readRecord(input)?.title;
  return typeof title === 'string' ? title : null;
}

function readRequestedSessionTitle(toolName: string, input: unknown): string | null {
  if (isTitleActionExecute(toolName, input)) return readTitle(readRecord(input)?.input);
  return isChangeTitleToolLikeName(toolName) ? readTitle(input) : null;
}

// A version is either a semantic version (0.2.21, v0.2.21-beta2.2, 0.2.21-beta2.4+dev.3) or a release-candidate
// label (rc4, rc4+dev.1). Exactly one such token may differ; the rest of the title must match character for character.
const SESSION_TITLE_VERSION_TOKEN = /(?<![A-Za-z0-9])(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?|[Rr][Cc]\d+(?:\+dev\.\d+)?)(?![A-Za-z0-9])/g;

function getSingleVersionToken(title: string): Readonly<{ value: string; before: string; after: string }> | null {
  const matches = Array.from(title.matchAll(SESSION_TITLE_VERSION_TOKEN));
  if (matches.length !== 1) return null;
  const match = matches[0];
  const value = match[0];
  const start = match.index;
  if (typeof start !== 'number') return null;
  return { value, before: title.slice(0, start), after: title.slice(start + value.length) };
}

/** Locked titles permit a release/build version refresh, but preserve the exact surrounding title text. */
export function isVersionOnlySessionTitleUpdate(currentTitle: string | null, requestedTitle: string | null): boolean {
  if (currentTitle === null || requestedTitle === null || currentTitle === requestedTitle) return false;
  const current = getSingleVersionToken(currentTitle);
  const requested = getSingleVersionToken(requestedTitle);
  return current !== null
    && requested !== null
    && current.value !== requested.value
    && current.before === requested.before
    && current.after === requested.after;
}
export function isAgentSessionTitleToolCall(toolName: string, input: unknown): boolean {
  return isChangeTitleToolLikeName(toolName)
    || isTitleActionExecute(toolName, input);
}

/**
 * Enforces the title mode at the write boundary, not just in the prompt: start-only ('initial')
 * mode behaves as disabled once the Happier Session already has a title, so a replayed or
 * stale instruction cannot make an agent overwrite it. Explicit user renames do not pass here.
 */
export function shouldDenyAgentSessionTitleToolCall(params: Readonly<{
  settings: unknown;
  sessionMetadata?: unknown;
  toolName: string;
  input: unknown;
}>): boolean {
  if (!isAgentSessionTitleToolCall(params.toolName, params.input)) return false;
  if (resolveCodingPromptSessionTitleInstructionModeV1(params.settings, params.sessionMetadata) !== 'disabled') return false;
  return !isVersionOnlySessionTitleUpdate(
    getSessionTitleFromMetadata(params.sessionMetadata),
    readRequestedSessionTitle(params.toolName, params.input),
  );
}
