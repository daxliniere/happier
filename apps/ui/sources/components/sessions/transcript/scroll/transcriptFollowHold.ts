import { Platform } from 'react-native';

/**
 * Marks a transcript surface the reader is about to click (an answer/options block): while a
 * mouse pointer rests on it, automatic live-tail follow is paused so the target cannot slide
 * under the cursor. Manual scrolling and explicit commands are unaffected.
 *
 * Spread `TRANSCRIPT_FOLLOW_HOLD_WEB_PROPS` onto the block's container View; react-native-web
 * renders it as `data-transcript-follow-hold`. Empty on native, which has no hover.
 */
export const TRANSCRIPT_FOLLOW_HOLD_WEB_PROPS: Readonly<{ dataSet?: Readonly<Record<string, string>> }> =
    Platform.OS === 'web' ? { dataSet: { transcriptFollowHold: 'true' } } : {};

export const TRANSCRIPT_FOLLOW_HOLD_SELECTOR = '[data-transcript-follow-hold]';

type ClosestCapable = Readonly<{ closest: (selector: string) => unknown }>;

function isInsideFollowHold(node: unknown): boolean {
    if (!node || typeof (node as Partial<ClosestCapable>).closest !== 'function') return false;
    return (node as ClosestCapable).closest(TRANSCRIPT_FOLLOW_HOLD_SELECTOR) != null;
}

/**
 * Resolves the hold from a web `pointerover` / `pointerout` crossing on the transcript scroller.
 * `over` reports where the pointer arrived; `out` reports where it is going (`relatedTarget`,
 * null when it leaves the window). Returns null for pointers that cannot hover (touch): a tap
 * has no reliable "left" event to end the pause.
 */
export function resolveTranscriptFollowHoldCrossing(
    kind: 'over' | 'out',
    event: unknown,
): boolean | null {
    const candidate = (event as { nativeEvent?: unknown } | null)?.nativeEvent ?? event;
    const crossing = candidate as { pointerType?: unknown; relatedTarget?: unknown; target?: unknown } | null;
    if (!crossing) return null;
    if (crossing.pointerType !== 'mouse' && crossing.pointerType !== 'pen') return null;
    return isInsideFollowHold(kind === 'over' ? crossing.target : crossing.relatedTarget);
}
