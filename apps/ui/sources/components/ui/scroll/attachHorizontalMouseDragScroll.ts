type AttachHorizontalMouseDragScrollParams = Readonly<{
    node: HTMLElement;
    onScroll?: () => void;
    /**
     * Pixel threshold before we treat the gesture as a drag (vs. click).
     * Defaults to 3.
     */
    dragThresholdPx?: number;
}>;

export function attachHorizontalMouseDragScroll(params: AttachHorizontalMouseDragScrollParams) {
    const dragThresholdPx = params.dragThresholdPx ?? 3;
    const node = params.node;
    const w = node.ownerDocument.defaultView;
    const previousCursor = node.style.cursor;

    let isDown = false;
    let startX = 0;
    let startScrollLeft = 0;
    let didDrag = false;

    const onMouseDown = (e: MouseEvent) => {
        if (e.button !== 0) return;
        didDrag = false;
        if (node.scrollWidth <= node.clientWidth) return;
        isDown = true;
        startX = e.clientX;
        startScrollLeft = node.scrollLeft ?? 0;
    };

    const onMouseMove = (e: MouseEvent) => {
        if (!isDown) return;
        const dx = e.clientX - startX;
        if (!didDrag) {
            if (Math.abs(dx) <= dragThresholdPx) return;
            didDrag = true;
            node.style.cursor = 'grabbing';
        }
        node.scrollLeft = startScrollLeft - dx;
        params.onScroll?.();
        e.preventDefault();
    };

    const onMouseUp = () => {
        if (isDown && didDrag) node.style.cursor = previousCursor;
        isDown = false;
    };

    const onClickCapture = (e: MouseEvent) => {
        if (!didDrag || e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
        didDrag = false;
    };

    node.addEventListener('mousedown', onMouseDown, { capture: true });
    // Listen on window so the drag continues even if the cursor leaves the node.
    w?.addEventListener('mousemove', onMouseMove, true);
    w?.addEventListener('mouseup', onMouseUp, true);
    w?.addEventListener('blur', onMouseUp);
    node.addEventListener('click', onClickCapture, { capture: true });

    return () => {
        onMouseUp();
        node.removeEventListener('mousedown', onMouseDown, true);
        w?.removeEventListener('mousemove', onMouseMove, true);
        w?.removeEventListener('mouseup', onMouseUp, true);
        w?.removeEventListener('blur', onMouseUp);
        node.removeEventListener('click', onClickCapture, true);
    };
}
