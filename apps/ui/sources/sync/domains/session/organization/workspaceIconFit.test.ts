import { describe, expect, it } from 'vitest';

import { fitWorkspaceIconToLimit, type WorkspaceIconEncoder } from './workspaceIconFit';

const bytesOf = (length: number) => new Uint8Array(length).fill(7);

describe('fitWorkspaceIconToLimit', () => {
    it('keeps a small image untouched, so an animated GIF stays animated', async () => {
        const encode: WorkspaceIconEncoder = async () => { throw new Error('must not re-encode'); };
        const source = bytesOf(100);
        expect(await fitWorkspaceIconToLimit({ bytes: source, mime: 'image/gif', maxBytes: 1000, encode }))
            .toEqual({ bytes: source, mime: 'image/gif' });
    });

    it('shrinks an oversized image until it fits, trying lossless first at the largest edge', async () => {
        const attempts: string[] = [];
        const encode: WorkspaceIconEncoder = async ({ edge, mime, quality }) => {
            attempts.push(`${edge}/${mime}/${quality}`);
            return edge <= 128 && mime === 'image/webp' && quality <= 0.7 ? bytesOf(900) : bytesOf(5000);
        };
        const result = await fitWorkspaceIconToLimit({ bytes: bytesOf(200_000), mime: 'image/png', maxBytes: 1000, encode });
        expect(result).toEqual({ bytes: bytesOf(900), mime: 'image/webp' });
        expect(attempts[0]).toBe('256/image/png/1');
    });

    it('reports failure when nothing fits or the platform cannot encode', async () => {
        expect(await fitWorkspaceIconToLimit({ bytes: bytesOf(200_000), mime: 'image/png', maxBytes: 1000, encode: async () => bytesOf(5000) })).toBeNull();
        expect(await fitWorkspaceIconToLimit({ bytes: bytesOf(200_000), mime: 'image/png', maxBytes: 1000, encode: async () => null })).toBeNull();
    });

    it('stops when cancelled', async () => {
        const controller = new AbortController();
        const encode: WorkspaceIconEncoder = async () => { controller.abort(); return bytesOf(5000); };
        expect(await fitWorkspaceIconToLimit({ bytes: bytesOf(200_000), mime: 'image/png', maxBytes: 1000, encode, signal: controller.signal })).toBeNull();
    });
});
