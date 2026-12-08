import { decodeBase64 } from '@/encryption/base64';

import type { WorkspaceIconEncoder } from './workspaceIconFit';

const FORMATS = { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpeg' } as const;

/** Native encoder: resizes and re-encodes the picked file through expo-image-manipulator. */
export function createWorkspaceIconEncoder(source: Readonly<{ bytes: Uint8Array; mime: string; uri: string | null }>): WorkspaceIconEncoder {
    return async ({ edge, mime, quality }) => {
        if (!source.uri) return null;
        try {
            const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
            const loaded = await ImageManipulator.manipulate(source.uri).renderAsync();
            const scale = Math.min(1, edge / Math.max(loaded.width, loaded.height));
            const context = ImageManipulator.manipulate(source.uri);
            if (scale < 1) {
                context.resize(loaded.width >= loaded.height ? { width: Math.round(loaded.width * scale) } : { height: Math.round(loaded.height * scale) });
            }
            const rendered = await context.renderAsync();
            const saved = await rendered.saveAsync({
                format: SaveFormat[FORMATS[mime].toUpperCase() as 'PNG' | 'WEBP' | 'JPEG'],
                compress: quality,
                base64: true,
            });
            return saved.base64 ? decodeBase64(saved.base64) : null;
        } catch {
            return null;
        }
    };
}
