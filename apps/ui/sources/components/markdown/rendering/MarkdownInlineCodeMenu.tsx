import * as React from 'react';

import { FloatingOverlay } from '@/components/ui/overlays/FloatingOverlay';
import { ActionListSection, type ActionListItem } from '@/components/ui/lists/ActionListSection';
import { Popover } from '@/components/ui/popover/Popover';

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
            placement="bottom"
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
