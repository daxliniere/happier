import { withTimeout } from '@/utils/timing/time';

const REFRESH_REQUEST_DEADLINE_MS = 30_000;

/** A stalled refresh POST cannot hold the UI indefinitely; abort it when the wait ends. */
export async function withRefreshRequestDeadline<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    try {
        return await withTimeout(
            () => request(controller.signal),
            REFRESH_REQUEST_DEADLINE_MS,
            'provider usage refresh request',
        );
    } finally {
        controller.abort();
    }
}
