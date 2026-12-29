import * as React from 'react';

import { FloatingOverlay } from '@/components/ui/overlays/FloatingOverlay';
import { ActionListSection, type ActionListItem } from '@/components/ui/lists/ActionListSection';
import { Popover } from '@/components/ui/popover/Popover';

// Three menu rows plus the overlay's padding and outline.
const MENU_MIN_SPACE_BELOW = 200;

export function MarkdownInlineCodeMenu(props: Readonly<{
    anchorRect: Readonly<{ left: number; top: number; width: number; height: number }>;
    actions: readonly ActionListItem[];
    onClose: () => void;
}>) {
    return (
        <Popover
            open
            anchor={{ kind: 'rect', rect: props.anchorRect, coordinateSpace: 'window' }}
            boundaryRef={null}
            // Below the span while the menu fits there, otherwise above it.
            placement="auto-vertical"
            placementMinSpace={MENU_MIN_SPACE_BELOW}
            edgePadding={{ horizontal: 12, vertical: 12 }}
            portal={{ web: { target: 'body' }, native: true, matchAnchorWidth: false, anchorAlign: 'start' }}
            maxWidthCap={280}
            onRequestClose={props.onClose}
        >
            {({ maxWidth }) => (
                <FloatingOverlay containerStyle={{ width: Math.min(maxWidth, 220) }}>
                    <ActionListSection actions={props.actions} />
                </FloatingOverlay>
            )}
        </Popover>
    );
}
