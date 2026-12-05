/**
 * The owner's HUD arrangement. Rings listed in `order` come first in that order; any other (for
 * example a newly connected account) keeps its natural position after them.
 */
export function orderProviderUsageStripEntries<TEntry extends Readonly<{ key: string }>>(
    entries: readonly TEntry[],
    order: readonly string[],
): TEntry[] {
    const position = (entry: TEntry) => {
        const index = order.indexOf(entry.key);
        return index < 0 ? order.length : index;
    };
    return [...entries].sort((left, right) => position(left) - position(right));
}

export function arrangeProviderUsageStripEntries<TEntry extends Readonly<{ key: string }>>(
    entries: readonly TEntry[],
    order: readonly string[],
    hiddenKeys: readonly string[],
): TEntry[] {
    return orderProviderUsageStripEntries(entries, order).filter((entry) => !hiddenKeys.includes(entry.key));
}
