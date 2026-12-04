import { useShallow } from 'zustand/react/shallow';

import { EMPTY_MODEL_ORDER } from '@/sync/domains/models/modelOrdering';
import { getStorage } from '@/sync/domains/state/storageStore';

export function useModelOrder(backendTargetKey: string | null | undefined): readonly string[] {
    return getStorage()(useShallow((state) => (
        (backendTargetKey ? state.settings?.modelOrderByBackendTargetKeyV1?.[backendTargetKey] : undefined) ?? EMPTY_MODEL_ORDER
    )));
}
