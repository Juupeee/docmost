import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileTask } from '@docmost/db/types/entity.types';
import { FileImportSource } from '../utils/file.utils';
import { ImportService } from './import.service';
import { FileImportTaskService } from './file-import-task.service';

jest.mock('p-limit', () => ({
  __esModule: true,
  default: () => (task: () => Promise<void>) => task(),
}));
jest.mock('@sindresorhus/slugify', () => ({
  __esModule: true,
  default: (title: string) => title.toLowerCase(),
}));

const parentId = '0123456789abcdef0123456789abcdef';
const childId = 'fedcba9876543210fedcba9876543210';

describe('Notion archive import when a folder name differs from the page file name', () => {
  let extractDir: string;

  beforeAll(async () => {
    extractDir = await mkdtemp(join(tmpdir(), 'docmost-notion-parent-'));
    await writeFile(
      join(extractDir, `Parent ${parentId}.html`),
      `<html><body><h1>Parent</h1><p>Parent body</p>` +
        `<p><a href="Parent/Child ${childId}.html">Child</a></p></body></html>`,
    );
    await mkdir(join(extractDir, 'Parent'));
    await writeFile(
      join(extractDir, 'Parent', `Child ${childId}.html`),
      `<html><body><h1>Child</h1><p>Child body</p>` +
        `<p><a href="../Parent ${parentId}.html">Parent</a></p></body></html>`,
    );
  });

  afterAll(() => rm(extractDir, { recursive: true, force: true }));

  it('keeps the parent page content and resolves links to it', async () => {
    const inserted: any[] = [];
    const backlinks: any[][] = [];
    const trx = {
      insertInto: () => ({
        values: (value: any) => ({
          execute: async () => {
            inserted.push(value);
          },
        }),
      }),
    };
    const db = {
      selectFrom: () => ({
        select: () => ({
          where: () => ({
            executeTakeFirst: async () => ({ slug: 'space' }),
          }),
        }),
      }),
      transaction: () => ({ execute: async (callback: any) => callback(trx) }),
    };
    const importService = new ImportService(
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );
    const service = new FileImportTaskService(
      {} as any,
      importService,
      { nextPagePosition: async () => 'a0' } as any,
      {
        insertBacklink: async (rows: any[]) => {
          backlinks.push(rows);
        },
      } as any,
      db as any,
      { processAttachments: async ({ html }: { html: string }) => html } as any,
      {} as any,
      { emit: jest.fn() } as any,
      { logBatchWithContext: jest.fn() } as any,
    );

    await service.processGenericImport({
      extractDir,
      fileTask: {
        id: 'task',
        spaceId: 'space-id',
        workspaceId: 'workspace-id',
        creatorId: 'user-id',
        source: FileImportSource.Notion,
      } as FileTask,
    });

    const parent = inserted.find((page) => page.title === 'Parent');
    const child = inserted.find((page) => page.title === 'Child');

    expect(parent).toBeDefined();
    expect(child).toBeDefined();
    expect(parent.textContent).toContain('Parent body');
    expect(child.textContent).toContain('Child body');
    expect(child.parentPageId).toBe(parent.id);
    expect(backlinks.flat()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourcePageId: child.id,
          targetPageId: parent.id,
        }),
        expect.objectContaining({
          sourcePageId: parent.id,
          targetPageId: child.id,
        }),
      ]),
    );
  });
});
