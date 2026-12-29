import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FileItem, FileSuggestionScope } from '@/sync/domains/input/suggestionFile';
import {
    clearTranscriptInlineCodeResolutionCache,
    resolveTranscriptInlineCodeActions,
} from './resolveTranscriptInlineCodeActions';

const SCOPE: FileSuggestionScope = {
    machineId: 'm1',
    path: '/work/repo',
};

describe('resolveTranscriptInlineCodeActions', () => {
    beforeEach(() => {
        clearTranscriptInlineCodeResolutionCache();
    });

    it('returns null immediately without querying the machine when opening files is disabled', async () => {
        const statFile = vi.fn();
        const openFile = vi.fn();
        const openFolder = vi.fn();

        const actions = await resolveTranscriptInlineCodeActions({
            text: 'apps/ui/sources/App.tsx',
            canOpenFiles: false,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder,
            statFile,
        });

        expect(actions).toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('returns null for multiline text, external URLs, or dot-segments without calling statFile', async () => {
        const statFile = vi.fn();
        const base = {
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
        };

        await expect(resolveTranscriptInlineCodeActions({ ...base, text: 'line1\nline2' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: 'https://example.com/docs' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '.' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '..' })).resolves.toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('returns Open file with parsed line anchors when stat reports a file', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'file' as const }));
        const openFile = vi.fn();
        const openFolder = vi.fn();

        const actions = await resolveTranscriptInlineCodeActions({
            text: 'apps/ui/sources/App.tsx:42',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder,
            statFile,
        });

        expect(statFile).toHaveBeenCalledWith('s1', 'apps/ui/sources/App.tsx');
        expect(actions).toHaveLength(1);
        expect(actions?.[0]?.id).toBe('open-file');
        actions?.[0]?.onPress();
        expect(openFile).toHaveBeenCalledWith({
            filePath: 'apps/ui/sources/App.tsx',
            anchor: { kind: 'line', filePath: 'apps/ui/sources/App.tsx', line: 42 },
        });
        expect(openFolder).not.toHaveBeenCalled();
    });

    it('returns Open folder for bare special-character directory names at workspace root', async () => {
        const folderName = '0.2.21-beta1.6+dev.5_(Double-click_to_copy_formatted_text)';
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'directory' as const }));
        const openFile = vi.fn();
        const openFolder = vi.fn();

        const actions = await resolveTranscriptInlineCodeActions({
            text: folderName,
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder,
            statFile,
        });

        expect(statFile).toHaveBeenCalledWith('s1', folderName);
        expect(actions).toHaveLength(1);
        expect(actions?.[0]?.id).toBe('open-folder');
        actions?.[0]?.onPress();
        expect(openFolder).toHaveBeenCalledWith(folderName);
        expect(openFile).not.toHaveBeenCalled();
    });

    it('strips trailing slashes when resolving and opening a folder', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'directory' as const }));
        const openFolder = vi.fn();

        const actions = await resolveTranscriptInlineCodeActions({
            text: 'worktrees/0.2.21-beta2.4+dev.4 (Double-click to copy formatted text)/',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder,
            statFile,
        });

        expect(statFile).toHaveBeenCalledWith('s1', 'worktrees/0.2.21-beta2.4+dev.4 (Double-click to copy formatted text)');
        expect(actions).toHaveLength(1);
        expect(actions?.[0]?.id).toBe('open-folder');
        actions?.[0]?.onPress();
        expect(openFolder).toHaveBeenCalledWith('worktrees/0.2.21-beta2.4+dev.4 (Double-click to copy formatted text)');
    });

    it('returns null when a bare lookalike string does not exist on the machine', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: false }));

        const actions = await resolveTranscriptInlineCodeActions({
            text: '0.2.21-beta1.6+dev.5_(Double-click_to_copy_formatted_text)',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
            resolveFileSuggestionScope: () => SCOPE,
            getIndexedFiles: () => [],
        });

        expect(actions).toBeNull();
    });

    it('resolves a unique nested folder or file from the warm in-memory index without scanning', async () => {
        const nestedFolder = 'worktrees/0.2.21-beta1.6+dev.5_(Double-click_to_copy_formatted_text)';
        const statFile = vi.fn(async (_sessionId: string, targetPath: string) => {
            if (targetPath === nestedFolder) {
                return { success: true as const, exists: true, kind: 'directory' as const };
            }
            if (targetPath === 'apps/ui/sources/components/markdown/MarkdownView.tsx') {
                return { success: true as const, exists: true, kind: 'file' as const };
            }
            return { success: true as const, exists: false };
        });
        const indexed: FileItem[] = [
            {
                fileName: '0.2.21-beta1.6+dev.5_(Double-click_to_copy_formatted_text)/',
                filePath: 'worktrees/',
                fullPath: `${nestedFolder}/`,
                fileType: 'folder',
            },
            {
                fileName: 'MarkdownView.tsx',
                filePath: 'apps/ui/sources/components/markdown/',
                fullPath: 'apps/ui/sources/components/markdown/MarkdownView.tsx',
                fileType: 'file',
            },
        ];
        const openFile = vi.fn();
        const openFolder = vi.fn();

        const folderActions = await resolveTranscriptInlineCodeActions({
            text: '0.2.21-beta1.6+dev.5_(Double-click_to_copy_formatted_text)',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder,
            statFile,
            resolveFileSuggestionScope: () => SCOPE,
            getIndexedFiles: () => indexed,
        });

        expect(folderActions).toHaveLength(1);
        expect(folderActions?.[0]?.id).toBe('open-folder');
        folderActions?.[0]?.onPress();
        expect(openFolder).toHaveBeenCalledWith(nestedFolder);

        const fileActions = await resolveTranscriptInlineCodeActions({
            text: 'MarkdownView.tsx:15',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder,
            statFile,
            resolveFileSuggestionScope: () => SCOPE,
            getIndexedFiles: () => indexed,
        });

        expect(fileActions).toHaveLength(1);
        expect(fileActions?.[0]?.id).toBe('open-file');
        fileActions?.[0]?.onPress();
        expect(openFile).toHaveBeenCalledWith({
            filePath: 'apps/ui/sources/components/markdown/MarkdownView.tsx',
            anchor: { kind: 'line', filePath: 'apps/ui/sources/components/markdown/MarkdownView.tsx', line: 15 },
        });
    });

    it('returns null when multiple entries in the warm index share the same bare name', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: false }));
        const indexed: FileItem[] = [
            { fileName: 'index.ts', filePath: 'a/', fullPath: 'a/index.ts', fileType: 'file' },
            { fileName: 'index.ts', filePath: 'b/', fullPath: 'b/index.ts', fileType: 'file' },
        ];

        const actions = await resolveTranscriptInlineCodeActions({
            text: 'index.ts',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
            resolveFileSuggestionScope: () => SCOPE,
            getIndexedFiles: () => indexed,
        });

        expect(actions).toBeNull();
        expect(statFile).toHaveBeenCalledTimes(1);
    });

    it('returns null for directories outside the workspace, while still opening external files', async () => {
        const statFile = vi.fn(async (_sessionId: string, targetPath: string) => {
            if (targetPath === '/external/folder') {
                return { success: true as const, exists: true, kind: 'directory' as const };
            }
            return { success: true as const, exists: true, kind: 'file' as const };
        });
        const openFile = vi.fn();

        const externalFolder = await resolveTranscriptInlineCodeActions({
            text: '/external/folder',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder: vi.fn(),
            statFile,
        });
        expect(externalFolder).toBeNull();

        const externalFile = await resolveTranscriptInlineCodeActions({
            text: '/external/report.md:5',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder: vi.fn(),
            statFile,
        });
        expect(externalFile?.[0]?.id).toBe('open-file');
        externalFile?.[0]?.onPress();
        expect(openFile).toHaveBeenCalledWith({
            filePath: '/external/report.md',
            anchor: { kind: 'line', filePath: '/external/report.md', line: 5 },
        });
    });

    it('falls back to null on stat timeout without caching the transient failure', async () => {
        let finish!: () => void;
        const slow = new Promise((resolve) => { finish = () => resolve({ success: false }); });
        const statFile = vi
            .fn()
            .mockImplementationOnce(() => slow)
            .mockResolvedValueOnce({ success: true as const, exists: true, kind: 'file' as const });

        const timedOut = await resolveTranscriptInlineCodeActions({
            text: 'README.md',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
            timeoutMs: 10,
        });
        expect(timedOut).toBeNull();
        const retry = resolveTranscriptInlineCodeActions({
            text: 'README.md', canOpenFiles: true, sessionId: 's1', workspacePath: '/work/repo',
            openFile: vi.fn(), openFolder: vi.fn(), statFile,
        });
        finish();
        expect(await retry).toBeNull();
        expect(statFile).toHaveBeenCalledTimes(1);

        const recovered = await resolveTranscriptInlineCodeActions({
            text: 'README.md',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
            timeoutMs: 10,
        });
        expect(recovered?.[0]?.id).toBe('open-file');
    });

    it('caches successful stat lookups briefly across different line anchors on the same file', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'file' as const }));
        const openFile = vi.fn();

        const first = await resolveTranscriptInlineCodeActions({
            text: 'src/index.ts:10',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder: vi.fn(),
            statFile,
        });
        const second = await resolveTranscriptInlineCodeActions({
            text: 'src/index.ts:25',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile,
            openFolder: vi.fn(),
            statFile,
        });

        expect(statFile).toHaveBeenCalledTimes(1);
        first?.[0]?.onPress();
        second?.[0]?.onPress();
        expect(openFile).toHaveBeenNthCalledWith(1, {
            filePath: 'src/index.ts',
            anchor: { kind: 'line', filePath: 'src/index.ts', line: 10 },
        });
        expect(openFile).toHaveBeenNthCalledWith(2, {
            filePath: 'src/index.ts',
            anchor: { kind: 'line', filePath: 'src/index.ts', line: 25 },
        });
    });

    it('bounds cached paths and drops them after the reuse interval even when idle', async () => {
        vi.useFakeTimers();
        try {
            const statFile = vi.fn(async () => ({ success: true, exists: false }));
            const lookup = (text: string) => resolveTranscriptInlineCodeActions({
                text, canOpenFiles: true, sessionId: 's1', workspacePath: '/repo',
                openFile: vi.fn(), openFolder: vi.fn(), statFile,
            });
            for (let i = 0; i < 65; i++) await lookup(`file-${i}`);
            await lookup('file-0');
            expect(statFile).toHaveBeenCalledTimes(66);
            vi.advanceTimersByTime(15_000);
            expect(clearTranscriptInlineCodeResolutionCache()).toBe(0);
            await lookup('file-0');
            expect(statFile).toHaveBeenCalledTimes(67);
        } finally {
            clearTranscriptInlineCodeResolutionCache();
            vi.useRealTimers();
        }
    });

    it('keeps literal percent sequences instead of decoding them as URL escapes', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'file' as const }));

        const actions = await resolveTranscriptInlineCodeActions({
            text: 'docs/100%25-done%41.md',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
        });

        expect(statFile).toHaveBeenCalledWith('s1', 'docs/100%25-done%41.md');
        expect(actions?.[0]?.id).toBe('open-file');
    });

    it('does not send prose-like spans without a path separator to the machine', async () => {
        const statFile = vi.fn();
        const actions = await resolveTranscriptInlineCodeActions({
            text: 'git status',
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/work/repo',
            openFile: vi.fn(),
            openFolder: vi.fn(),
            statFile,
        });

        expect(actions).toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('does not reuse a cached stat across different workspace targets for the same session', async () => {
        const statFile = vi
            .fn()
            .mockResolvedValueOnce({ success: true as const, exists: true, kind: 'file' as const })
            .mockResolvedValueOnce({ success: true as const, exists: false });
        const base = { text: 'README.md', canOpenFiles: true, sessionId: 's1', openFile: vi.fn(), openFolder: vi.fn(), statFile };

        const first = await resolveTranscriptInlineCodeActions({ ...base, workspacePath: '/work/a' });
        const second = await resolveTranscriptInlineCodeActions({ ...base, workspacePath: '/work/b' });

        expect(first?.[0]?.id).toBe('open-file');
        expect(second).toBeNull();
        expect(statFile).toHaveBeenCalledTimes(2);
    });

    it('never stats network shares or UNC paths', async () => {
        const statFile = vi.fn();
        const base = { canOpenFiles: true, sessionId: 's1', workspacePath: '/work/repo', openFile: vi.fn(), openFolder: vi.fn(), statFile };

        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '\\\\server\\share\\a.txt' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '//server/share/a.txt' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: 'file://server/share/a.txt' })).resolves.toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('accepts spaced folder names with a trailing slash and paths longer than 300 characters', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'directory' as const }));
        const base = { canOpenFiles: true, sessionId: 's1', workspacePath: '/work/repo', openFile: vi.fn(), openFolder: vi.fn(), statFile };
        const long = `${'segment/'.repeat(50)}leaf`;

        expect((await resolveTranscriptInlineCodeActions({ ...base, text: 'my folder/' }))?.[0]?.id).toBe('open-folder');
        expect((await resolveTranscriptInlineCodeActions({ ...base, text: long }))?.[0]?.id).toBe('open-folder');
    });

    it('does not reuse a cached stat across machines that share a session and workspace path', async () => {
        const statFile = vi
            .fn()
            .mockResolvedValueOnce({ success: true as const, exists: true, kind: 'file' as const })
            .mockResolvedValueOnce({ success: true as const, exists: false });
        const base = { text: 'README.md', canOpenFiles: true, sessionId: 's1', workspacePath: '/work/a', openFile: vi.fn(), openFolder: vi.fn(), statFile };

        const first = await resolveTranscriptInlineCodeActions({ ...base, resolveFileSuggestionScope: () => ({ machineId: 'm1', path: '/work/a' }) });
        const second = await resolveTranscriptInlineCodeActions({ ...base, resolveFileSuggestionScope: () => ({ machineId: 'm2', path: '/work/a' }) });

        expect(first?.[0]?.id).toBe('open-file');
        expect(second).toBeNull();
        expect(statFile).toHaveBeenCalledTimes(2);
    });

    it('requires the full UNC workspace identity and a contained child before lookup', async () => {
        const statFile = vi.fn(async () => ({ success: true, exists: true, kind: 'directory' }));
        const openFolder = vi.fn();
        const base = { canOpenFiles: true, sessionId: 's1', workspacePath: '//trusted/share/work/repo', openFile: vi.fn(), openFolder, statFile };
        for (const text of [
            '//other/share/work/repo/file',
            '//trusted/other/work/repo/file',
            '//trusted/share/repo/file',
            '//trusted/share/work/repo/../file',
            '//trusted/share/work/repo/sub/../../file',
        ]) {
            expect(await resolveTranscriptInlineCodeActions({ ...base, text })).toBeNull();
        }
        expect(statFile).not.toHaveBeenCalled();
        const actions = await resolveTranscriptInlineCodeActions({ ...base, text: '//TRUSTED/share/work/repo/My Folder' });
        actions?.[0]?.onPress();
        expect(openFolder).toHaveBeenCalledWith('My Folder');
    });

    it.each(['//trusted/share/work/repo/README.md', './README.md', '/work/repo/README.md', 'file:///work/repo/README.md'])(
        'does not substitute a nested index match for missing explicit %s', async (text) => {
        const actions = await resolveTranscriptInlineCodeActions({
            text,
            canOpenFiles: true, sessionId: 's1', workspacePath: text.startsWith('//') ? '//trusted/share/work/repo' : '/work/repo',
            openFile: vi.fn(), openFolder: vi.fn(),
            statFile: async () => ({ success: true, exists: false }),
            resolveFileSuggestionScope: () => SCOPE,
            getIndexedFiles: () => [{ fileName: 'README.md', filePath: 'docs/', fullPath: 'docs/README.md', fileType: 'file' }],
        });
        expect(actions).toBeNull();
    });

    it('maps a Windows UNC path that points inside the workspace onto the workspace-relative path', async () => {
        const statFile = vi.fn(async () => ({ success: true as const, exists: true, kind: 'directory' as const }));
        const openFolder = vi.fn();
        const base = {
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/GGGG/projects/Get Bent Games/Pizza Parlour',
            openFile: vi.fn(),
            openFolder,
            statFile,
        };

        const actions = await resolveTranscriptInlineCodeActions({
            ...base,
            text: '\\\\GGGG\\GGGG\\PROJECTS\\Get Bent Games\\Pizza Parlour\\Builds\\compression-test',
        });

        expect(statFile).toHaveBeenCalledWith('s1', 'Builds/compression-test');
        expect(actions?.[0]?.id).toBe('open-folder');
        actions?.[0]?.onPress();
        expect(openFolder).toHaveBeenCalledWith('Builds/compression-test');

        statFile.mockClear();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '//other/GGGG/PROJECTS/Get Bent Games/Pizza Parlour/Builds' })).resolves.toBeNull();
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: '\\\\GGGG\\GGGG\\PROJECTS\\Other\\..\\..\\secret' })).resolves.toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('opens a file elsewhere on the projects share by its local path, but not a folder', async () => {
        const statFile = vi.fn(async (_sessionId: string, path: string) =>
            ({ success: true as const, exists: true, kind: path.endsWith('.zip') ? 'file' as const : 'directory' as const }));
        const openFile = vi.fn();
        const base = {
            canOpenFiles: true,
            sessionId: 's1',
            workspacePath: '/GGGG/projects/Get Bent Games/Perfect Slice',
            openFile,
            openFolder: vi.fn(),
            statFile,
        };
        const folder = '\\\\GGGG\\GGGG\\PROJECTS\\Get Bent Games\\Odd 0ne Out\\Builds';

        const actions = await resolveTranscriptInlineCodeActions({ ...base, text: `${folder}\\game.zip` });
        actions?.[0]?.onPress();

        const local = '/GGGG/projects/Get Bent Games/Odd 0ne Out/Builds';
        expect(statFile).toHaveBeenCalledWith('s1', `${local}/game.zip`);
        expect(openFile).toHaveBeenCalledWith({ filePath: `${local}/game.zip` });
        await expect(resolveTranscriptInlineCodeActions({ ...base, text: folder })).resolves.toBeNull();

        statFile.mockClear();
        await expect(resolveTranscriptInlineCodeActions({ ...base, workspacePath: '/work/repo', text: `${folder}\\game.zip` })).resolves.toBeNull();
        expect(statFile).not.toHaveBeenCalled();
    });

    it('rejects a UNC path whose dot segment only shows once the line anchor is stripped', async () => {
        const statFile = vi.fn();
        const base = {
            canOpenFiles: true, sessionId: 's1', workspacePath: '/GGGG/projects/Get Bent Games/Perfect Slice',
            openFile: vi.fn(), openFolder: vi.fn(), statFile,
        };

        for (const tail of ['..:1', '..#L1', 'Get Bent Games/..:1', 'Get Bent Games/Perfect Slice/..:1']) {
            await expect(resolveTranscriptInlineCodeActions({ ...base, text: `//GGGG/GGGG/PROJECTS/${tail}` })).resolves.toBeNull();
        }
        expect(statFile).not.toHaveBeenCalled();
    });
});
