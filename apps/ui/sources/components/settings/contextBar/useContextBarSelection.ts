import * as React from 'react';

import { useSettingMutable } from '@/sync/domains/state/storage';

type UseContextBarSelectionArgs = Readonly<{
    selectionKey: string;
    defaultMachineId: string | null;
    defaultWorkspacePath?: string | null;
    /**
     * When provided, a stored machine outside this list is treated as absent, so the automatic default
     * applies in memory without overwriting the stored preference. The stored choice applies again as
     * soon as the machine becomes available.
     */
    validMachineIds?: readonly string[] | null;
}>;

type StoredContextSelection = Readonly<{
    machineId?: string | null;
    workspacePath?: string | null;
}>;

function readStoredSelection(
    selectionsByKey: Record<string, StoredContextSelection> | null | undefined,
    selectionKey: string,
): StoredContextSelection | null {
    if (!selectionKey) return null;
    const stored = selectionsByKey?.[selectionKey];
    return stored && typeof stored === 'object' ? stored : null;
}

export function useContextBarSelection(args: UseContextBarSelectionArgs) {
    const [contextSelectionsV1, setContextSelectionsV1] = useSettingMutable('contextSelectionsV1');
    const storedSelection = readStoredSelection(contextSelectionsV1?.selectionsByKey, args.selectionKey);
    const storedMachineId = storedSelection?.machineId ?? null;
    const storedWorkspacePath = storedSelection?.workspacePath ?? null;
    const defaultWorkspacePath = args.defaultWorkspacePath ?? '';

    // The selection is derived rather than mirrored into local state: a stored preference always wins,
    // but only while it names an available machine. An unavailable stored machine falls back to the
    // automatic default in memory without destroying the preference, and an explicit choice is never
    // overridden when the automatic default changes underneath it.
    const storedMachineIsValid = storedMachineId !== null
        && (!args.validMachineIds || args.validMachineIds.includes(storedMachineId));
    const machineId = storedMachineIsValid ? storedMachineId : (args.defaultMachineId ?? null);
    // Machine and workspace are a pair: a workspace stored for a machine that is currently unavailable
    // must not leak onto the fallback machine.
    const workspacePath = storedMachineId !== null && !storedMachineIsValid
        ? defaultWorkspacePath
        : (storedWorkspacePath ?? defaultWorkspacePath);

    const persistSelection = React.useCallback((nextSelection: StoredContextSelection) => {
        const normalizedSelection = {
            machineId: nextSelection.machineId ?? null,
            workspacePath: nextSelection.workspacePath ?? null,
        };
        const currentSelection = readStoredSelection(contextSelectionsV1?.selectionsByKey, args.selectionKey);
        if (
            (currentSelection?.machineId ?? null) === normalizedSelection.machineId
            && (currentSelection?.workspacePath ?? null) === normalizedSelection.workspacePath
        ) {
            return;
        }
        setContextSelectionsV1({
            v: 1,
            selectionsByKey: {
                ...(contextSelectionsV1?.selectionsByKey ?? {}),
                [args.selectionKey]: normalizedSelection,
            },
        });
    }, [args.selectionKey, contextSelectionsV1?.selectionsByKey, setContextSelectionsV1]);

    // Explicit choices persist even when they match the current effective selection: the selection may
    // currently come from the automatic default, and choosing it deliberately must stick when the
    // default later changes. The comparison is against the STORED preference instead, so a programmatic
    // repair that re-applies what is already stored does not write again, and neither does a repair
    // applying an empty selection before machines are available.
    const setMachineId = React.useCallback((nextMachineId: string | null) => {
        if ((storedMachineId ?? null) === (nextMachineId ?? null)) {
            return;
        }
        persistSelection({
            machineId: nextMachineId,
            workspacePath,
        });
    }, [persistSelection, storedMachineId, workspacePath]);

    const setWorkspacePath = React.useCallback((nextWorkspacePath: string) => {
        if (storedWorkspacePath === nextWorkspacePath) {
            return;
        }
        persistSelection({
            machineId,
            workspacePath: nextWorkspacePath,
        });
    }, [machineId, persistSelection, storedWorkspacePath, workspacePath]);

    // Machine and workspace are stored as a pair, so changing them together must be a single write:
    // two sequential writes would each merge against state captured before the other one landed.
    const setSelection = React.useCallback((nextSelection: StoredContextSelection) => {
        persistSelection({
            machineId: nextSelection.machineId ?? null,
            workspacePath: nextSelection.workspacePath ?? null,
        });
    }, [persistSelection]);

    return {
        machineId,
        setMachineId,
        workspacePath,
        setWorkspacePath,
        setSelection,
    };
}
