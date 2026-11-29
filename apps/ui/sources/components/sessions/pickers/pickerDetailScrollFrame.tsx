import * as React from 'react';

/**
 * The height a detail pane's scroll frame offers to a picker it hosts, or null when the
 * picker relies on the pane's own scroller.
 *
 * A split chip-picker pane bounds its detail column and scrolls it as one block, which
 * carries the picker's header — title, summary, refresh, Done — out of view with the
 * option list. A pane that wants the header to stay put provides its scroll frame's
 * height here; the picker then pins its header and scrolls only its option list inside
 * that frame. `null` (the default) keeps the picker a plain block of the host's scroller.
 */
const PickerDetailScrollFrameContext = React.createContext<number | null>(null);

export const PickerDetailScrollFrameProvider = PickerDetailScrollFrameContext.Provider;

export function usePickerDetailScrollFrameHeight(): number | null {
    return React.useContext(PickerDetailScrollFrameContext);
}
