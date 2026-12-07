import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileImportSource } from '../utils/file.utils';
import { FileImportTaskService } from './file-import-task.service';

jest.mock('@sindresorhus/slugify', () => ({
  __esModule: true,
  default: (text: string) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
}));

jest.mock('p-limit', () => ({
  __esModule: true,
  default: () => (task: () => Promise<void>) => task(),
}));

const WORKSPACE_ID = '019a2000-0000-7000-8000-000000000001';
const SPACE_ID = '019a2000-0000-7000-8000-000000000002';
const CREATOR_ID = '019a2000-0000-7000-8000-000000000003';
const PARENT_FILE = 'Parent 0123456789abcdef0123456789abcdef.html';
const CHILD_FILE = 'Parent/Child fedcba9876543210fedcba9876543210.html';

function makeService() {
  const inserted: any[] = [];

  const trx: any = {
    insertInto: () => ({
      values: (values: any) => ({
        execute: async () => {
          inserted.push(values);
        },
      }),
    }),
  };

  const spacesQuery: any = {
    select: () => spacesQuery,
    where: () => spacesQuery,
    executeTakeFirst: async () => ({ slug: 'docs' }),
  };

  const db: any = {
    selectFrom: () => spacesQuery,
    transaction: () => ({ execute: (cb: any) => cb(trx) }),
  };

  const importService = {
    processHTML: jest.fn(async (_html: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    })),
    extractTitleAndRemoveHeading: jest.fn(() => ({
      title: null,
      prosemirrorJson: { type: 'doc', content: [{ type: 'paragraph' }] },
    })),
    createYdoc: jest.fn(async () => null),
  };

  const backlinkRepo = { insertBacklink: jest.fn(async () => undefined) };
  const pageService = { nextPagePosition: jest.fn(async () => 'a0') };
  const importAttachmentService = {
    processAttachments: jest.fn(async ({ html }: { html: string }) => html),
  };
  const eventEmitter = { emit: jest.fn() };
  const auditService = { logBatchWithContext: jest.fn() };

  const service = new FileImportTaskService(
    {} as any,
    importService as any,
    pageService as any,
    backlinkRepo as any,
    db,
    importAttachmentService as any,
    {} as any,
    eventEmitter as any,
    auditService as any,
  );

  return { service, inserted, importService };
}

async function writeFixture(extractDir: string) {
  await fs.mkdir(path.join(extractDir, 'Parent'), { recursive: true });
  await fs.writeFile(
    path.join(extractDir, PARENT_FILE),
    '<html><body><h1>Parent</h1><p>Parent body</p></body></html>',
  );
  await fs.writeFile(
    path.join(extractDir, CHILD_FILE),
    `<html><body><h1>Child</h1><p>Child body</p><a href="../${encodeURIComponent(
      PARENT_FILE,
    )}">Parent</a></body></html>`,
  );
}

describe('FileImportTaskService Notion import', () => {
  let extractDir: string;

  beforeEach(async () => {
    extractDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docmost-import-'));
  });

  afterEach(async () => {
    await fs.rm(extractDir, { recursive: true, force: true });
  });

  it('imports the content of a parent page whose folder name differs from its file name', async () => {
    const { service, importService } = makeService();
    await writeFixture(extractDir);

    await service.processGenericImport({
      extractDir,
      fileTask: {
        id: 'task-1',
        source: FileImportSource.Notion,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        creatorId: CREATOR_ID,
      } as any,
    });

    const parentHtml = importService.processHTML.mock.calls.find(([html]) =>
      String(html).includes('Parent body'),
    );

    expect(parentHtml).toBeDefined();
  });

  it('resolves a link to a parent page that was re-keyed to its folder path', async () => {
    const { service, inserted, importService } = makeService();
    await writeFixture(extractDir);

    await service.processGenericImport({
      extractDir,
      fileTask: {
        id: 'task-1',
        source: FileImportSource.Notion,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        creatorId: CREATOR_ID,
      } as any,
    });

    const parent = inserted.find((page) => page.title === 'Parent');
    expect(parent).toBeDefined();

    const childHtml = importService.processHTML.mock.calls.find(([html]) =>
      String(html).includes('Child body'),
    );

    expect(childHtml).toBeDefined();
    expect(String(childHtml![0])).toContain(`data-entity-id="${parent.id}"`);
  });
});
