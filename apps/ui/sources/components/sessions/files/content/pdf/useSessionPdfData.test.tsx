import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMachineFixture, createSessionFixture, renderHook, standardCleanup } from '@/dev/testkit';
import { RPC_METHODS } from '@happier-dev/protocol/rpc';
import { createEncryptedTransferChunkEnvelope } from '@/sync/domains/transfers/runtime/bulkTransferPipeline/transferChunkEncryption';
import { PDF_PREVIEW_MAX_BYTES, useSessionPdfData } from './useSessionPdfData';

const boundary = vi.hoisted(() => ({ rpc: vi.fn(), size: 3 }));
vi.mock('@/text', async () => {
    const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
    return createTextModuleMock({ translate: (key) => key });
});
// Network transport boundary; download routing and decryption stay real.
vi.mock('@/sync/api/session/apiSocket', () => ({ apiSocket: { sessionRPC: boundary.rpc, machineRPC: boundary.rpc } }));

describe('Android PDF data', () => {
    beforeEach(async () => {
        const { storage } = await import('@/sync/domains/state/storage');
        storage.setState({
            sessions: { s1: createSessionFixture({ id: 's1', active: true, metadata: { machineId: 'm1', path: '/workspace', host: 'test-machine' } }) },
            machines: { m1: createMachineFixture({ id: 'm1', active: true }) },
        });
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ features: { machines: { enabled: true, transfer: { enabled: true, serverRouted: { enabled: true } } } }, capabilities: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        let recipientPublicKeyBase64 = '';
        boundary.rpc.mockImplementation(async (_id: string, method: string, payload: { recipientPublicKeyBase64?: string; downloadId: string; index: number }) => {
            if (method === RPC_METHODS.DAEMON_BULK_TRANSFER_DOWNLOAD_INIT) {
                recipientPublicKeyBase64 = payload.recipientPublicKeyBase64 ?? '';
                return { success: true, downloadId: 'pdf', name: 'doc.pdf', sizeBytes: boundary.size, chunkSizeBytes: 3 };
            }
            if (method === RPC_METHODS.DAEMON_BULK_TRANSFER_DOWNLOAD_CHUNK) {
                return {
                    success: true, isLast: true,
                    ...await createEncryptedTransferChunkEnvelope({
                        transferId: payload.downloadId, sequence: payload.index, payload: new Uint8Array([1, 2, 3]),
                        recipientPublicKeyBase64, randomBytes: length => new Uint8Array(length).fill(19),
                    }),
                };
            }
            if (method === RPC_METHODS.STAT_FILE) return { success: true, exists: true, kind: 'file', sizeBytes: boundary.size, modifiedMs: 1 };
            return { success: true };
        });
    });
    afterEach(() => { standardCleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

    it('hands the decrypted file over as base64 pieces', async () => {
        boundary.size = 3;
        const hook = await renderHook(() => useSessionPdfData({ sessionId: 's1', filePath: 'doc.pdf', enabled: true }));
        await vi.waitFor(() => expect(hook.getCurrent().state.status).not.toBe('loading'));
        expect(hook.getCurrent().state).toMatchObject({ error: null, status: 'loaded', chunks: ['AQID'] });
    });

    it('refuses a document over the phone ceiling before reading it', async () => {
        boundary.size = PDF_PREVIEW_MAX_BYTES + 1;
        const hook = await renderHook(() => useSessionPdfData({ sessionId: 's1', filePath: 'doc.pdf', enabled: true }));
        await vi.waitFor(() => expect(hook.getCurrent().state.status).toBe('error'));
        expect(boundary.rpc.mock.calls.map((call) => call[1])).not.toContain(RPC_METHODS.DAEMON_BULK_TRANSFER_DOWNLOAD_CHUNK);
    });
});
