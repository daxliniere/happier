import { describe, expect, it } from 'vitest';

import { runTranscriptPrependOlderLoad } from './runTranscriptPrependOlderLoad';

type Params = Parameters<typeof runTranscriptPrependOlderLoad>[0];

// Only the facts the early in-flight return reads; the rest of the pipeline is never reached.
function busyParams(options: Params['options']): Params {
    return {
        isReady: true,
        loadOlderInFlight: { current: true },
        options,
        showOlderLoadSpinner: () => {},
    } as unknown as Params;
}

describe('runTranscriptPrependOlderLoad while another page is loading', () => {
    it('tells a caller that asks, so a jump can wait instead of giving up', async () => {
        await expect(runTranscriptPrependOlderLoad(busyParams({ reportInFlight: true })))
            .resolves.toMatchObject({ status: 'in_flight', hasMore: true });
    });

    it('still answers null to ordinary pagination callers', async () => {
        await expect(runTranscriptPrependOlderLoad(busyParams({}))).resolves.toBeNull();
    });
});
