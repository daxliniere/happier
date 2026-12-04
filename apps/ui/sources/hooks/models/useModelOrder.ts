import { EMPTY_MODEL_ORDER } from '@/sync/domains/models/modelOrdering';
import { useSetting } from '@/sync/domains/state/storage';

export function useModelOrder(backendTargetKey: string | null | undefined): readonly string[] {
    const orders = useSetting('modelOrderByBackendTargetKeyV1');
    return (backendTargetKey ? orders?.[backendTargetKey] : undefined) ?? EMPTY_MODEL_ORDER;
}
