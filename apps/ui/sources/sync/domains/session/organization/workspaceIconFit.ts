export type WorkspaceIconEncodeMime = 'image/png' | 'image/webp' | 'image/jpeg';

/** Re-renders the picked image no larger than `edge` px on its longest side. Null: this platform cannot. */
export type WorkspaceIconEncoder = (input: Readonly<{
    edge: number;
    mime: WorkspaceIconEncodeMime;
    quality: number;
}>) => Promise<Uint8Array | null>;

// The icon is drawn at roughly 18–32 px, so 256 px already covers 8x displays.
const EDGES_PX = [256, 192, 128, 96, 64] as const;
// Lossless first (keeps sharp edges and transparency), then lossy WebP (keeps transparency), then
// JPEG as the last resort for photographs, which has no transparency.
const ATTEMPTS: ReadonlyArray<Readonly<{ mime: WorkspaceIconEncodeMime; quality: number }>> = [
    { mime: 'image/png', quality: 1 },
    { mime: 'image/webp', quality: 0.9 },
    { mime: 'image/webp', quality: 0.7 },
    { mime: 'image/webp', quality: 0.5 },
    { mime: 'image/jpeg', quality: 0.7 },
    { mime: 'image/jpeg', quality: 0.5 },
];

export type FittedWorkspaceIcon = Readonly<{ bytes: Uint8Array; mime: string }>;

/**
 * Returns the picked image unchanged when it already fits (an animated GIF stays animated), otherwise
 * the largest re-encoding that fits `maxBytes`, or null when nothing fits or the platform cannot encode.
 */
export async function fitWorkspaceIconToLimit(input: Readonly<{
    bytes: Uint8Array;
    mime: string;
    maxBytes: number;
    encode: WorkspaceIconEncoder;
    signal?: AbortSignal;
}>): Promise<FittedWorkspaceIcon | null> {
    if (input.bytes.length <= input.maxBytes) return { bytes: input.bytes, mime: input.mime };
    for (const edge of EDGES_PX) {
        for (const attempt of ATTEMPTS) {
            if (input.signal?.aborted) return null;
            const encoded = await input.encode({ edge, ...attempt });
            if (input.signal?.aborted) return null;
            // A null result means the platform cannot produce this format; try the next one.
            if (encoded && encoded.length <= input.maxBytes) return { bytes: encoded, mime: attempt.mime };
        }
    }
    return null;
}
