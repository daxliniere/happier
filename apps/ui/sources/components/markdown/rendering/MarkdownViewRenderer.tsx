import * as React from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { Platform, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';

import { CopiedPill } from '@/components/ui/copy/CopiedPill';
import { useTemporaryCopyFeedback } from '@/components/ui/copy/useTemporaryCopyFeedback';
import { popupOutlineStyle } from '@/components/ui/overlays/popupOutlineStyle';
import { t } from '@/text';
import { setClipboardStringSafe } from '@/utils/ui/clipboard';
import type { ActionListItem } from '@/components/ui/lists/ActionListSection';

import type { Option, OptionLongPressHandler } from '../MarkdownBlockView';
import type { MarkdownInlineCodeAction, MarkdownInlineCodeActionsResolver, MarkdownSelectionAction, MarkdownSourceRange, MarkdownSourceRangeAction, MarkdownSourceRangeLayoutObserver } from '../MarkdownView';
import { usePreparedStreamingMarkdown, type MarkdownStreamingMode } from '../streaming/usePreparedStreamingMarkdown';
import type { StreamingTextRevealPreset } from '../streaming/streamingTextRevealConfig';
import type { MarkdownRenderingProfile } from './MarkdownRenderingProfile';
import type { MarkdownRenderSegment } from './markdownRenderSegmentTypes';
import { claimInlineCodeGesture, releaseInlineCodeGesture } from './inlineCodeGestureClaim';
import { MarkdownInlineCodeMenu } from './MarkdownInlineCodeMenu';
import { MarkdownSegmentView } from './MarkdownSegmentView';
import { MarkdownCodeBlockWrapKeyProvider } from '../MarkdownCodeBlockWrapState';
import {
    readMarkdownRenderSegmentsCache,
    writeMarkdownRenderSegmentsCache,
} from './markdownRenderSegmentsCache';
import { reuseUnchangedMarkdownRenderSegments } from './reuseUnchangedMarkdownRenderSegments';
import { splitMarkdownRenderSegments } from './splitMarkdownRenderSegments';
import { StaticMarkdownRenderPlaceholder } from './StaticMarkdownRenderPlaceholder';
import { useDelayedStaticMarkdownRenderPlaceholder } from './useDelayedStaticMarkdownRenderPlaceholder';

type MarkdownViewRendererProps = Readonly<{
    testID?: string;
    markdown: string;
    onOptionPress?: (option: Option) => void;
    onOptionLongPress?: OptionLongPressHandler;
    onLinkPress?: (url: string) => boolean | void;
    resolveInlineCodeActions?: MarkdownInlineCodeActionsResolver;
    textStyle?: StyleProp<TextStyle>;
    selectable: boolean;
    profile: MarkdownRenderingProfile;
    streamingMode: MarkdownStreamingMode;
    streamingAnimated: boolean;
    streamingParseCacheKey?: string | null;
    codeBlockStateKey?: string;
    streamingRevealPreset?: StreamingTextRevealPreset;
    staticRenderPlaceholderEnabled?: boolean;
    sourceRangeLayoutObserver?: MarkdownSourceRangeLayoutObserver;
    onPressSourceRange?: (action: MarkdownSourceRangeAction) => void;
    renderAfterSourceRange?: (action: MarkdownSourceRangeAction) => React.ReactNode;
    highlightSourceRange?: MarkdownSourceRange | null;
    selectionActions?: readonly MarkdownSelectionAction[];
    agentTexMath: boolean;
}>;

function readStreamingSegmentCache(params: Readonly<{
    parseCacheKey: string | null | undefined;
    preparedMarkdown: string;
    streamingMode: MarkdownStreamingMode;
    splitEnrichedSourceRanges: boolean;
}>): MarkdownRenderSegment[] | null {
    if (params.streamingMode !== 'streaming') return null;
    if (params.splitEnrichedSourceRanges) return null;
    const key = typeof params.parseCacheKey === 'string' && params.parseCacheKey.length > 0
        ? params.parseCacheKey
        : null;
    if (!key) return null;
    return readMarkdownRenderSegmentsCache(`stream:${key}`, params.preparedMarkdown);
}

function writeStreamingSegmentCache(params: Readonly<{
    parseCacheKey: string | null | undefined;
    preparedMarkdown: string;
    streamingMode: MarkdownStreamingMode;
    splitEnrichedSourceRanges: boolean;
    segments: MarkdownRenderSegment[];
}>): void {
    if (params.streamingMode !== 'streaming') return;
    if (params.splitEnrichedSourceRanges) return;
    const key = typeof params.parseCacheKey === 'string' && params.parseCacheKey.length > 0
        ? params.parseCacheKey
        : null;
    if (!key) return;
    writeMarkdownRenderSegmentsCache(`stream:${key}`, params.preparedMarkdown, params.segments);
}

export const MarkdownViewRenderer = React.memo((props: MarkdownViewRendererProps) => {
    const preparedMarkdown = usePreparedStreamingMarkdown({
        markdown: props.markdown,
        mode: props.streamingMode,
    });
    const sourceRangeInteractionsActive = Boolean(
        props.sourceRangeLayoutObserver ||
        props.onPressSourceRange ||
        props.renderAfterSourceRange ||
        props.highlightSourceRange,
    );
    // Last split for the same split options; reused per unchanged segment while a message grows.
    const previousSplitRef = React.useRef<Readonly<{ options: string; segments: MarkdownRenderSegment[] }> | null>(null);
    const segments = React.useMemo(() => {
        const cached = readStreamingSegmentCache({
            parseCacheKey: props.streamingParseCacheKey,
            preparedMarkdown,
            streamingMode: props.streamingMode,
            splitEnrichedSourceRanges: sourceRangeInteractionsActive,
        });
        const splitOptions = `${props.streamingMode}:${sourceRangeInteractionsActive}`;
        const previous = previousSplitRef.current?.options === splitOptions ? previousSplitRef.current.segments : null;
        const nextSegments = reuseUnchangedMarkdownRenderSegments(previous, cached ?? splitMarkdownRenderSegments({
            markdown: preparedMarkdown,
            streamingMode: props.streamingMode,
            streamingRepair: 'prepared',
            splitEnrichedSourceRanges: sourceRangeInteractionsActive,
        }));
        previousSplitRef.current = { options: splitOptions, segments: nextSegments };
        if (cached) return nextSegments;
        writeStreamingSegmentCache({
            parseCacheKey: props.streamingParseCacheKey,
            preparedMarkdown,
            streamingMode: props.streamingMode,
            splitEnrichedSourceRanges: sourceRangeInteractionsActive,
            segments: nextSegments,
        });
        return nextSegments;
    }, [preparedMarkdown, props.streamingMode, props.streamingParseCacheKey, sourceRangeInteractionsActive]);
    const segmentKeys = React.useMemo(() => {
        if (!props.sourceRangeLayoutObserver) return segments.map((segment) => segment.key);
        const occurrences = new Map<string, number>();
        return segments.map((segment) => {
            const occurrence = occurrences.get(segment.sourceHash) ?? 0;
            occurrences.set(segment.sourceHash, occurrence + 1);
            return `${segment.sourceHash}:${occurrence}`;
        });
    }, [segments, props.sourceRangeLayoutObserver]);
    const contentRef = React.useRef<View>(null);
    const measureSourceRanges = React.useCallback(() => {
        if (Platform.OS !== 'web' || !props.sourceRangeLayoutObserver) return;
        // RNW View refs expose the DOM node. ResizeObserver does not report pure position changes.
        const element = contentRef.current as unknown as HTMLElement | null;
        if (typeof element?.getBoundingClientRect !== 'function') return;
        const top = element.getBoundingClientRect().top;
        const layouts = Array.from(element.children).map((child) => {
            const rectangle = child.getBoundingClientRect();
            return { y: rectangle.top - top, height: rectangle.height };
        });
        // Read all geometry before the scroll owner writes its corrected offset.
        layouts.forEach((layout, index) => {
            const segment = segments[index];
            if (segment) props.sourceRangeLayoutObserver?.onLayout(segment, layout);
        });
    }, [segments, props.sourceRangeLayoutObserver]);
    React.useLayoutEffect(() => {
        props.sourceRangeLayoutObserver?.onRanges(segments);
        measureSourceRanges();
    }, [segments, props.sourceRangeLayoutObserver, measureSourceRanges]);
    const streamingReveal = props.streamingMode === 'streaming' && props.streamingAnimated === true;
    const staticRenderPlaceholder = useDelayedStaticMarkdownRenderPlaceholder({
        enabled:
            props.staticRenderPlaceholderEnabled === true &&
            Platform.OS !== 'web' &&
            props.streamingMode === 'static' &&
            props.markdown.trim().length > 0,
        contentKey: props.markdown,
    });

    return (
        <View testID={props.testID} style={styles.root}>
            <View
                ref={contentRef}
                testID="markdown-static-render-content"
                onLayout={(event) => {
                    staticRenderPlaceholder.onContentLayout(event);
                    measureSourceRanges();
                }}
                style={styles.content}
            >
                {segments.map((segment, index) => (
                    <MarkdownCodeBlockWrapKeyProvider
                        key={segmentKeys[index]}
                        value={props.codeBlockStateKey ? JSON.stringify([props.codeBlockStateKey, segment.sourceStart]) : null}
                    >
                        <MarkdownSegmentView
                            segment={segment}
                            selectable={props.selectable}
                            onOptionPress={props.onOptionPress}
                            onOptionLongPress={props.onOptionLongPress}
                            onLinkPress={props.onLinkPress}
                            textStyle={props.textStyle}
                            profile={props.profile}
                            streamingReveal={streamingReveal}
                            streamingRevealPreset={props.streamingRevealPreset}
                            sourceRangeInteractionsActive={sourceRangeInteractionsActive}
                            sourceRangeLayoutObserver={props.sourceRangeLayoutObserver}
                            onPressSourceRange={props.onPressSourceRange}
                            renderAfterSourceRange={props.renderAfterSourceRange}
                            highlightSourceRange={props.highlightSourceRange}
                            selectionActions={props.selectionActions}
                            agentTexMath={props.agentTexMath}
                        />
                    </MarkdownCodeBlockWrapKeyProvider>
                ))}
            </View>
            {Platform.OS === 'web' ? <MarkdownInlineCodeCopy contentRef={contentRef} resolveActions={props.resolveInlineCodeActions} /> : null}
            {staticRenderPlaceholder.visible ? <StaticMarkdownRenderPlaceholder /> : null}
        </View>
    );
});

// Shared across Markdown views so a lookup from an earlier message can never replace a newer gesture's result.
let latestInlineCodeGesture = 0;

function MarkdownInlineCodeCopy({ contentRef, resolveActions }: Readonly<{
    contentRef: React.RefObject<View | null>;
    resolveActions?: MarkdownInlineCodeActionsResolver;
}>) {
    const { theme } = useUnistyles();
    const { copiedKey, markCopied } = useTemporaryCopyFeedback();
    const [anchor, setAnchor] = React.useState<DOMRect | null>(null);
    const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null);
    const [menu, setMenu] = React.useState<Readonly<{
        gesture: number;
        text: string;
        rect: DOMRect;
        actions: readonly MarkdownInlineCodeAction[];
        clearOriginalSelection: () => void;
    }> | null>(null);
    const toastRef = React.useRef<HTMLDivElement>(null);
    const resolveActionsRef = React.useRef(resolveActions);
    resolveActionsRef.current = resolveActions;

    const copyWithFeedback = React.useCallback((text: string, rect: DOMRect, isStillMounted: () => boolean) => {
        void setClipboardStringSafe(text).then((copied) => {
            if (!copied || !isStillMounted()) return;
            setAnchor(rect);
            markCopied();
        });
    }, [markCopied]);

    React.useEffect(() => {
        const content = contentRef.current as unknown as HTMLElement | null;
        if (!content?.addEventListener) return;

        let ownGesture = 0;
        // RN Web's View does not forward an onDoubleClick prop.
        const copyInlineCode = (event: MouseEvent) => {
            if (!(event.target instanceof Element)) return;
            const code = event.target.closest('code, [data-markdown-inline-code]');
            if (!code || !content.contains(code) || code.closest('pre, a, button, [role="button"]')) return;
            const text = code.textContent;
            if (!text) return;

            event.stopPropagation();
            const gesture = ++latestInlineCodeGesture;
            releaseInlineCodeGesture(ownGesture);
            ownGesture = gesture;
            setMenu(null);
            const rect = code.getBoundingClientRect();
            const isStillMounted = () => gesture === latestInlineCodeGesture && content.isConnected && content.contains(code);
            const resolve = resolveActionsRef.current;
            if (!resolve) {
                copyWithFeedback(text, rect, isStillMounted);
                return;
            }
            claimInlineCodeGesture(gesture);
            const selection = content.ownerDocument.getSelection();
            const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
            const originalSelection = () => selection?.anchorNode === anchorNode && selection?.anchorOffset === anchorOffset
                && selection?.focusNode === focusNode && selection?.focusOffset === focusOffset;
            const clearOriginalSelection = () => {
                if (anchorNode && focusNode && code.contains(anchorNode) && code.contains(focusNode) && originalSelection()) {
                    selection?.removeAllRanges();
                }
            };
            // Only spans that name something openable get a menu; everything else copies at once.
            void resolve(text).catch(() => null).then((actions) => {
                if (selection && !selection.isCollapsed && !originalSelection()) {
                    releaseInlineCodeGesture(gesture);
                    return;
                }
                if (isStillMounted() && actions && actions.length > 0) {
                    setMenu({ gesture, text, rect, actions, clearOriginalSelection });
                    return;
                }
                releaseInlineCodeGesture(gesture);
                if (!actions?.length && gesture === latestInlineCodeGesture) copyWithFeedback(text, rect, isStillMounted);
            });
        };

        content.addEventListener('dblclick', copyInlineCode);
        return () => {
            content.removeEventListener('dblclick', copyInlineCode);
            releaseInlineCodeGesture(ownGesture);
        };
    }, [contentRef, copyWithFeedback]);

    const closeMenu = React.useCallback(() => {
        // Drop the double-clicked word so the Quote bubble does not appear once the menu goes away.
        menu?.clearOriginalSelection();
        if (menu) releaseInlineCodeGesture(menu.gesture);
        setMenu(null);
    }, [menu]);
    const menuActions = React.useMemo<ActionListItem[]>(() => {
        if (!menu) return [];
        return [
            {
                id: 'copy',
                testID: 'markdown-inline-code-menu-copy',
                label: t('common.copy'),
                onPress: () => {
                    closeMenu();
                    copyWithFeedback(menu.text, menu.rect, () => true);
                },
            },
            ...menu.actions.map((action) => ({
                id: action.id,
                testID: `markdown-inline-code-menu-${action.id}`,
                label: action.label,
                onPress: () => {
                    closeMenu();
                    action.onPress();
                },
            })),
        ];
    }, [closeMenu, copyWithFeedback, menu]);

    React.useLayoutEffect(() => {
        const content = contentRef.current as unknown as HTMLElement | null;
        const pill = toastRef.current?.firstElementChild;
        if (copiedKey === null || !content || !anchor || !pill) return;
        const origin = content.getBoundingClientRect();
        const { width, height } = pill.getBoundingClientRect();
        const bounds = getCopyFeedbackBounds(content, origin);
        const gap = 6;
        const fitsOnRight = anchor.right + gap + width <= bounds.right;
        const left = fitsOnRight ? anchor.right + gap : anchor.left;
        const top = fitsOnRight
            ? anchor.top + (anchor.height - height) / 2
            : anchor.bottom + gap + height <= bounds.bottom
                ? anchor.bottom + gap
                : anchor.top - gap - height;

        setPosition({
            left: Math.max(bounds.left, Math.min(left, bounds.right - width)) - origin.left,
            top: Math.max(bounds.top, Math.min(top, bounds.bottom - height)) - origin.top,
        });
    }, [anchor, contentRef, copiedKey]);

    const menuNode = menu ? (
        <MarkdownInlineCodeMenu anchorRect={menu.rect} actions={menuActions} onClose={closeMenu} />
    ) : null;

    return copiedKey === null ? menuNode : (
        <>
        {menuNode}
        <div
            ref={toastRef}
            style={{
                position: 'absolute',
                width: 'max-content',
                pointerEvents: 'none',
                visibility: position ? 'visible' : 'hidden',
                left: position?.left ?? 0,
                top: position?.top ?? 0,
            }}
        >
            <CopiedPill
                visible
                label={`${t('common.copied')}!`}
                testID="markdown-inline-code-copied"
                scale={1.2}
                style={popupOutlineStyle(theme)}
            />
        </div>
        </>
    );
}

function getCopyFeedbackBounds(content: HTMLElement, origin: DOMRect) {
    const { documentElement } = content.ownerDocument;
    const bounds = {
        left: Math.max(0, origin.left),
        right: Math.min(documentElement.clientWidth || window.innerWidth, origin.right),
        top: 0,
        bottom: documentElement.clientHeight || window.innerHeight,
    };

    // The toast is a sibling of the Markdown content and shares its clipping ancestors.
    for (let parent = content.parentElement; parent && parent !== documentElement; parent = parent.parentElement) {
        const style = window.getComputedStyle(parent);
        const overflowX = style.overflowX || style.overflow;
        const overflowY = style.overflowY || style.overflow;
        const clipsX = overflowX !== '' && overflowX !== 'visible';
        const clipsY = overflowY !== '' && overflowY !== 'visible';
        if (!clipsX && !clipsY) continue;
        const rect = parent.getBoundingClientRect();
        if (clipsX) {
            bounds.left = Math.max(bounds.left, rect.left);
            bounds.right = Math.min(bounds.right, rect.right);
        }
        if (clipsY) {
            bounds.top = Math.max(bounds.top, rect.top);
            bounds.bottom = Math.min(bounds.bottom, rect.bottom);
        }
    }
    return bounds;
}

const styles = {
    root: {
        width: '100%' as const,
    },
    content: {
        width: '100%' as const,
    },
};
