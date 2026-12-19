import {
    selectConnectedServiceQuotaMetersForLimitSelection,
    type ConnectedServiceAuthGroupQuotaLimitSelectionV1,
    type ConnectedServiceQuotaSnapshotV1,
} from '@happier-dev/protocol';
import { POOL_EXHAUSTED_METER_ID } from './poolQuotaExhaustion';

/**
 * Projects an account snapshot through the owning pool's allowance policy.
 * Account-level facts (identity, subscription and reset credits) stay intact;
 * only allowance meters are selected.
 */
export function projectConnectedServiceQuotaSnapshotForLimitSelection(
    snapshot: ConnectedServiceQuotaSnapshotV1 | null,
    selection?: ConnectedServiceAuthGroupQuotaLimitSelectionV1,
): ConnectedServiceQuotaSnapshotV1 | null {
    if (!snapshot || !selection || selection.mode === 'all') return snapshot;
    return {
        ...snapshot,
        meters: [
            ...selectConnectedServiceQuotaMetersForLimitSelection(
                snapshot.meters.filter((meter) => meter.meterId !== POOL_EXHAUSTED_METER_ID), selection,
            ),
            ...snapshot.meters.filter((meter) => meter.meterId === POOL_EXHAUSTED_METER_ID),
        ],
    };
}
