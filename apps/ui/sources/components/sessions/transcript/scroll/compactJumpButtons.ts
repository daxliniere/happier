// Below this message-pane width the jump pills would draw over the transcript text, so they drop
// their labels and show only the arrows (as on mobile). It is the PANE's width, not the screen's:
// a side panel open beside the messages narrows the pane on a wide desktop window.
export const JUMP_BUTTONS_COMPACT_BELOW_PANE_WIDTH_PX = 1145;

export function shouldUseCompactJumpButtons(paneWidthPx: number): boolean {
    return paneWidthPx < JUMP_BUTTONS_COMPACT_BELOW_PANE_WIDTH_PX;
}
