import * as React from 'react';
import {
    Platform,
    ScrollView,
    type ScrollViewProps,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import { ScrollView as GestureHandlerScrollView } from 'react-native-gesture-handler';
import { requireNativeViewManager } from 'expo-modules-core';

import { NativeTextSelectionSuppressionScope } from '@/components/ui/text/nativeTextSelection';

import { attachHorizontalMouseDragScroll } from './attachHorizontalMouseDragScroll';

type HorizontalOverflowScrollViewProps = Readonly<{
    children: React.ReactNode;
    testID?: string;
    style?: StyleProp<ViewStyle>;
    contentContainerStyle?: StyleProp<ViewStyle>;
    showsHorizontalScrollIndicator?: boolean;
    /** On web, let a vertical mouse wheel move this horizontal strip. */
    scrollHorizontallyOnWheel?: boolean;
    dragHorizontallyOnMouse?: boolean;
    /**
     * Keep native text selection on Android. Only for content with no other copy affordance, since
     * selection there competes with the horizontal drag (see below).
     */
    keepNativeTextSelection?: boolean;
    onScroll?: ScrollViewProps['onScroll'];
}>;

type NativeHorizontalOverflowContainerProps = Readonly<{
    children?: React.ReactNode;
    style?: StyleProp<ViewStyle>;
}>;

const NativeHorizontalOverflowContainer = Platform.OS === 'android'
    ? requireNativeViewManager<NativeHorizontalOverflowContainerProps>('HappierHorizontalOverflowContainer')
    : null;

// Fills a container sized by its own style (flex parents) and otherwise sizes the container to the
// content; `flex: 1` would collapse to zero height inside an auto-height container.
const NATIVE_CONTAINER_CHILD_STYLE: ViewStyle = { flexGrow: 1, flexShrink: 1, alignSelf: 'stretch' };

export const HorizontalOverflowScrollView = React.memo<HorizontalOverflowScrollViewProps>((props) => {
    const webScrollRef = React.useRef<ScrollView>(null);
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !props.dragHorizontallyOnMouse) return;
        const viewport = webScrollRef.current?.getScrollableNode() as HTMLElement | null | undefined;
        if (!viewport?.ownerDocument) return;
        return attachHorizontalMouseDragScroll({ node: viewport });
    }, [props.dragHorizontallyOnMouse]);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || !props.scrollHorizontallyOnWheel) return;
        const viewport = webScrollRef.current?.getScrollableNode() as HTMLElement | null | undefined;
        if (typeof viewport?.addEventListener !== 'function') return;

        const onWheel = (event: WheelEvent) => {
            if (event.defaultPrevented || event.ctrlKey || event.shiftKey) return;
            const mode = event.deltaMode;
            // Leave horizontal trackpad motion and modified wheel gestures to the browser.
            if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || viewport.scrollWidth <= viewport.clientWidth) return;

            const unit = mode === 1 ? 16 : mode === 2 ? viewport.clientWidth : 1;
            const before = viewport.scrollLeft;
            viewport.scrollLeft += event.deltaY * unit;
            // At either edge the wheel can still scroll the surrounding page.
            if (viewport.scrollLeft !== before) event.preventDefault();
        };
        viewport.addEventListener('wheel', onWheel, { passive: false });
        return () => viewport.removeEventListener('wheel', onWheel);
    }, [props.scrollHorizontallyOnWheel]);

    const sharedProps: ScrollViewProps = {
        testID: props.testID,
        horizontal: true,
        nestedScrollEnabled: true,
        showsHorizontalScrollIndicator: props.showsHorizontalScrollIndicator,
        style: props.style,
        contentContainerStyle: props.contentContainerStyle,
        ...(props.onScroll ? { onScroll: props.onScroll, scrollEventThrottle: 16 } : {}),
        // Android: a selectable TextView competes with the horizontal drag. A hesitant drag becomes a
        // long press that starts selection and shows the system magnifier mid-scroll.
        children: (
            <NativeTextSelectionSuppressionScope
                suppressed={Platform.OS === 'android' && props.keepNativeTextSelection !== true}
            >
                {props.children}
            </NativeTextSelectionSuppressionScope>
        ),
    };

    // Android: the transcript list is a native scroll container, so the platform ScrollView joins
    // Android nested scrolling directly. A gesture-handler ScrollView here arbitrates against the
    // native list separately and makes horizontal drags stall.
    if (Platform.OS === 'android') {
        const NativeContainer = NativeHorizontalOverflowContainer;
        if (NativeContainer) {
            return (
                <NativeContainer style={props.style}>
                    <ScrollView {...sharedProps} style={NATIVE_CONTAINER_CHILD_STYLE} />
                </NativeContainer>
            );
        }
    }

    if (Platform.OS === 'web') {
        return <ScrollView {...sharedProps} ref={webScrollRef} />;
    }

    if (Platform.OS === 'android') return <ScrollView {...sharedProps} />;

    return (
        <GestureHandlerScrollView
            {...sharedProps}
            disallowInterruption={true}
        />
    );
});
