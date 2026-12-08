import { SESSION_ORGANIZATION_MAX_DISPLAY_ENVELOPE_BYTES } from '@happier-dev/protocol';

// The image is base64 inside a display record. Encrypted accounts base64-encode the
// sealed record as well, so leave room for both encodings, the label, and envelope overhead.
export const MAX_WORKSPACE_ICON_UPLOAD_BYTES = SESSION_ORGANIZATION_MAX_DISPLAY_ENVELOPE_BYTES / 2;
// What the person may pick. Anything over MAX_WORKSPACE_ICON_UPLOAD_BYTES is resized and re-compressed to fit.
export const MAX_WORKSPACE_ICON_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_ENCODED_LENGTH = 4 * Math.ceil(MAX_WORKSPACE_ICON_UPLOAD_BYTES / 3);
const IMAGE_DATA_PREFIX = /^data:image\/(?:png|jpeg|gif|webp);base64,/;

export function readUploadedWorkspaceIconUri(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > MAX_ENCODED_LENGTH + 32) return null;
    const prefix = IMAGE_DATA_PREFIX.exec(value)?.[0];
    if (!prefix || value.length <= prefix.length || value.length - prefix.length > MAX_ENCODED_LENGTH) return null;
    return value;
}
