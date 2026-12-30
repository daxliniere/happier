import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMachineFixture, createSessionFixture, renderScreen, standardCleanup } from '@/dev/testkit';
import { Platform } from 'react-native';
import { FileBinaryState } from './FileScreenState';
import { refreshSessionFileDetails } from '../views/sessionFileDetails/refreshSessionFileDetails';
import { RPC_METHODS } from '@happier-dev/protocol/rpc';

const boundary = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock();
});
vi.mock('@/text', async () => {
    const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
    return createTextModuleMock({ translate: (key) => key });
});
vi.mock('@/sync/api/session/apiSocket', () => ({ apiSocket: { sessionRPC: boundary.rpc, machineRPC: boundary.rpc } }));

const theme = { colors: { surface: { base: 'base', inset: 'inset' }, border: { default: 'border' }, text: { secondary: 'secondary' } } };

function renderPdfState() {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    return renderScreen(<FileBinaryState theme={theme} filePath="doc.pdf" sessionId="s1" pdfPreview={{ revision: 'r1' }} />);
}

describe('session PDF file preview', () => {
    afterEach(() => { standardCleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

    it('offers the preview where the engine has a PDF viewer', async () => {
        vi.stubGlobal('navigator', { ...globalThis.navigator, pdfViewerEnabled: true });
        const screen = await renderPdfState();
        expect(screen.getTextContent()).toContain('files.pdfPreview');
        expect(screen.getTextContent()).not.toContain('files.cannotDisplayBinary');
    });

    it('keeps the plain binary state where the engine has no PDF viewer', async () => {
        vi.stubGlobal('navigator', { ...globalThis.navigator, pdfViewerEnabled: false });
        const screen = await renderPdfState();
        expect(screen.getTextContent()).toContain('files.cannotDisplayBinary');
        expect(screen.getTextContent()).not.toContain('files.pdfPreview');
    });

    it('classifies a PDF as a previewable binary with a revision, without reading it inline', async () => {
        const { storage } = await import('@/sync/domains/state/storage');
        storage.setState({
            sessions: { s1: createSessionFixture({ id: 's1', active: true, metadata: { machineId: 'm1', path: '/workspace', host: 'test-machine' } }) },
            machines: { m1: createMachineFixture({ id: 'm1', active: true }) },
        });
        boundary.rpc.mockImplementation(async (_id: string, method: string) => {
            if (method === RPC_METHODS.STAT_FILE) return { success: true, exists: true, kind: 'file', sizeBytes: 50_000_000, modifiedMs: 7 };
            throw new Error(`Unexpected RPC: ${method}`);
        });
        const result = await refreshSessionFileDetails({
            sessionId: 's1', sessionPath: '/workspace', sessionsReady: true, filePath: 'doc.pdf', diffMode: 'pending',
            includeDiff: false, includeFile: true,
        } as never);
        expect(result).toMatchObject({ error: null });
        expect(result).toHaveProperty('fileContent');
        expect((result as { fileContent?: unknown }).fileContent).toMatchObject({ isBinary: true, binaryMime: 'application/pdf', binaryPreviewRevision: '[50000000,7]' });
    });
});
