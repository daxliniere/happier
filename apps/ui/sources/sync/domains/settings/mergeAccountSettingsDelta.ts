function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function mergeAccountSettingsDelta<Snapshot extends Record<string, unknown>>(
    baseline: Snapshot,
    delta: Partial<Snapshot>,
): Snapshot {
    const merged = { ...baseline, ...delta };
    const previousOrders = baseline.modelOrderByBackendTargetKeyV1;
    const editedOrders = delta.modelOrderByBackendTargetKeyV1;
    if (!isRecord(previousOrders) || !isRecord(editedOrders)) return merged;
    // Each model-order edit carries only the provider changed by the user.
    return { ...merged, modelOrderByBackendTargetKeyV1: { ...previousOrders, ...editedOrders } };
}
