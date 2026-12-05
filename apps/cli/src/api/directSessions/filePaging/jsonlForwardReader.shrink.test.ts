import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { withTempDir } from '@/testkit/fs/tempDir';

import { readJsonlFileForward } from './jsonlForwardReader';

// Filesystem boundary: the file loses its content between the size check and the read.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      await actual.truncate(args[0] as string, 0);
      return actual.open(...args);
    },
  };
});

describe('readJsonlFileForward on a file that shrinks while open', () => {
  it('reports truncation instead of retrying the empty read', async () => withTempDir('happier-jsonl-shrink-', async (dir) => {
    const filePath = join(dir, 't.jsonl');
    await writeFile(filePath, '{"i":1}\n');
    const page = await readJsonlFileForward({ filePath, offsetBytes: 0, maxBytes: 1024, maxItems: 10 });
    expect(page).toMatchObject({ items: [], truncated: true, nextOffsetBytes: 0 });
  }), 5_000);
});
