import type { WorkspaceIconEncoder } from './workspaceIconFit';

/** Browser encoder: decodes once, then redraws on a canvas for each attempt. */
export function createWorkspaceIconEncoder(source: Readonly<{ bytes: Uint8Array; mime: string; uri: string | null }>): WorkspaceIconEncoder {
    let bitmap: Promise<ImageBitmap | null> | null = null;
    const load = () => bitmap ??= createImageBitmap(new Blob([source.bytes as BlobPart], { type: source.mime })).catch(() => null);
    return async ({ edge, mime, quality }) => {
        const image = await load();
        if (!image) return null;
        const scale = Math.min(1, edge / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) return null;
        if (mime === 'image/jpeg') {
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, width, height);
        }
        context.drawImage(image, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
        // A browser that cannot encode the requested type silently returns PNG; treat that as unsupported.
        if (!blob || blob.type !== mime) return null;
        return new Uint8Array(await blob.arrayBuffer());
    };
}
