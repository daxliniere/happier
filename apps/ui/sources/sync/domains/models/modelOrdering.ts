import { BackendTargetKeySchema } from '@happier-dev/protocol';
import { z } from 'zod';

import { opaqueSessionControlIdentifierSchema } from '@/sync/domains/sessionControl/opaqueIdentifiers';

export const ModelOrderByBackendTargetKeyV1Schema = z.record(
    BackendTargetKeySchema,
    z.array(opaqueSessionControlIdentifierSchema.refine((id) => id !== 'default')),
);

export const EMPTY_MODEL_ORDER: readonly string[] = Object.freeze([]);

export function sortItemsByModelOrder<Item>(
    items: readonly Item[],
    order: readonly string[],
    getModelIds: (item: Item) => readonly string[],
): readonly Item[] {
    if (order.length === 0 || items.length < 2) return items;
    const ranks = new Map(order.map((id, index) => [id, index]));
    ranks.set('default', -1);
    return items.map((item) => ({
        item,
        rank: getModelIds(item).reduce((rank, id) => Math.min(rank, ranks.get(id) ?? order.length), order.length),
    })).sort((left, right) => left.rank - right.rank).map(({ item }) => item);
}

/** Keep the saved slots of models that are outside the current inventory or search result. */
export function replaceModelOrderSlots<Item>(
    current: readonly Item[],
    reordered: readonly Item[],
    getId: (item: Item) => string,
): Item[] {
    const moved = new Set(reordered.map(getId));
    let nextIndex = 0;
    const result = current.map((item) => moved.has(getId(item)) ? reordered[nextIndex++]! : item);
    return [...result, ...reordered.slice(nextIndex)];
}
