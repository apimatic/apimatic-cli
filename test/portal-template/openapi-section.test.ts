import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import type { Document } from 'fumadocs-openapi';
import { withoutInternalOperations } from '../../portal-template/src/lib/openapi-filter';
import { openApiSection } from '../../portal-template/src/lib/openapi-section.server';

const ok = { 200: { description: 'ok' } };

describe('withoutInternalOperations', () => {
  const documentWith = (paths: Record<string, unknown>, extra: Record<string, unknown> = {}): Document =>
    ({ openapi: '3.1.0', info: { title: 'Pets', version: '1' }, paths, ...extra } as unknown as Document);

  const pathsOf = (document: Document) =>
    (document as unknown as { paths: Record<string, Record<string, unknown>> }).paths;

  it('removes an internal operation, and keeps the rest of the path item, deprecated operations included', () => {
    const document = documentWith({
      '/pets': {
        parameters: [{ name: 'limit', in: 'query' }],
        get: { operationId: 'list', responses: ok },
        post: { operationId: 'create', deprecated: true, responses: ok },
        put: { operationId: 'replace', 'x-internal': true, responses: ok }
      }
    });

    expect(pathsOf(withoutInternalOperations(document))['/pets']).to.deep.equal({
      parameters: [{ name: 'limit', in: 'query' }],
      get: { operationId: 'list', responses: ok },
      post: { operationId: 'create', deprecated: true, responses: ok }
    });
  });

  it('removes a path item left with no operation', () => {
    const document = documentWith({
      '/pets': { get: { operationId: 'list', responses: ok } },
      '/admin': { parameters: [], get: { operationId: 'admin', 'x-internal': true, responses: ok } }
    });

    expect(Object.keys(pathsOf(withoutInternalOperations(document)))).to.deep.equal(['/pets']);
  });

  // Only an actual `true` hides: `x-internal: "true"` is a vendor value like any other.
  it('hides only on true', () => {
    const document = documentWith({
      '/pets': { get: { operationId: 'list', 'x-internal': 'true', responses: ok } }
    });

    expect(withoutInternalOperations(document)).to.equal(document);
  });

  it('removes the webhooks it hides as it does the paths', () => {
    const document = documentWith(
      { '/pets': { get: { operationId: 'list', responses: ok } } },
      {
        webhooks: {
          adopted: { post: { operationId: 'adopted', 'x-internal': true, responses: ok } },
          born: { post: { operationId: 'born', responses: ok } }
        }
      }
    );

    const shown = withoutInternalOperations(document) as unknown as { webhooks: Record<string, unknown> };
    expect(Object.keys(shown.webhooks)).to.deep.equal(['born']);
  });

  it('removes a whole path marked internal', () => {
    const document = documentWith({
      '/pets': { get: { operationId: 'list', responses: ok } },
      '/admin': { 'x-internal': true, get: { operationId: 'admin', responses: ok } }
    });

    expect(Object.keys(pathsOf(withoutInternalOperations(document)))).to.deep.equal(['/pets']);
  });

  it('filters the operations OpenAPI 3.2 adds: query, and those under additionalOperations', () => {
    const document = documentWith({
      '/pets': {
        query: { operationId: 'search', 'x-internal': true, responses: ok },
        additionalOperations: {
          COPY: { operationId: 'copy', 'x-internal': true, responses: ok },
          LINK: { operationId: 'link', responses: ok }
        }
      }
    });

    expect(pathsOf(withoutInternalOperations(document))['/pets']).to.deep.equal({
      additionalOperations: { LINK: { operationId: 'link', responses: ok } }
    });
  });

  it('drops an emptied additionalOperations, and a path item it leaves with no operation', () => {
    const document = documentWith({
      '/pets': {
        get: { operationId: 'list', responses: ok },
        additionalOperations: { COPY: { operationId: 'copy', 'x-internal': true, responses: ok } }
      },
      '/admin': { additionalOperations: { PURGE: { operationId: 'purge', 'x-internal': true, responses: ok } } }
    });

    expect(pathsOf(withoutInternalOperations(document))).to.deep.equal({
      '/pets': { get: { operationId: 'list', responses: ok } }
    });
  });

  // Another path may share the component, so it is never edited; the path gets its own copy.
  it('follows a path item that is a reference, and inlines it only when something in it is hidden', () => {
    const shared = {
      get: { operationId: 'list', responses: ok },
      delete: { operationId: 'purge', 'x-internal': true, responses: ok }
    };
    const document = documentWith(
      {
        '/pets': { $ref: '#/components/pathItems/Pets', summary: 'Pets' },
        '/cats': { $ref: '#/components/pathItems/Cats' }
      },
      { components: { pathItems: { Pets: shared, Cats: { get: { operationId: 'cats', responses: ok } } } } }
    );

    const paths = pathsOf(withoutInternalOperations(document));

    expect(paths['/pets']).to.deep.equal({ summary: 'Pets', get: { operationId: 'list', responses: ok } });
    expect(paths['/cats']).to.deep.equal({ $ref: '#/components/pathItems/Cats' });
    expect(shared).to.have.property('delete');
  });

  // How a split specification reaches its path items once bundled: a component that is itself a
  // reference into an embedded file. Fumadocs follows the whole chain for a webhook.
  it('follows a chain of references to what it hides', () => {
    const document = documentWith(
      { '/pets': { get: { operationId: 'list', responses: ok } } },
      {
        webhooks: {
          adopted: { $ref: '#/components/pathItems/Adopted' },
          born: { $ref: '#/components/pathItems/Born' }
        },
        components: { pathItems: { Adopted: { $ref: '#/x-ext/abc1234' }, Born: { $ref: '#/x-ext/def5678' } } },
        'x-ext': {
          abc1234: { post: { operationId: 'adopted', 'x-internal': true, responses: ok } },
          def5678: {
            post: { operationId: 'born', responses: ok },
            put: { operationId: 'reborn', 'x-internal': true, responses: ok }
          }
        }
      }
    );

    const shown = withoutInternalOperations(document) as unknown as { webhooks: Record<string, unknown> };

    expect(shown.webhooks).to.deep.equal({ born: { post: { operationId: 'born', responses: ok } } });
  });

  // Fields beside a reference win over what it points to, so a path shared by two routes can
  // be marked internal on one of them.
  it('reads what is written beside a reference as part of the path item', () => {
    const document = documentWith(
      {
        '/pets': { $ref: '#/components/pathItems/Pets' },
        '/admin/pets': { $ref: '#/components/pathItems/Pets', 'x-internal': true }
      },
      {
        webhooks: { born: { $ref: '#/components/pathItems/Born', 'x-internal': true } },
        components: {
          pathItems: {
            Pets: { get: { operationId: 'list', responses: ok } },
            Born: { post: { operationId: 'born', responses: ok } }
          }
        }
      }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, Record<string, unknown>>;

    expect(Object.keys(shown.paths)).to.deep.equal(['/pets']);
    expect(shown.webhooks).to.deep.equal({});
  });

  it('leaves a reference it cannot read where it is', () => {
    const document = documentWith({
      '/pets': { $ref: '#/components/pathItems/100%' },
      '/admin': { get: { operationId: 'admin', 'x-internal': true, responses: ok } }
    });

    expect(pathsOf(withoutInternalOperations(document))).to.deep.equal({
      '/pets': { $ref: '#/components/pathItems/100%' }
    });
  });

  // Every page's payload carries the document's tags, so a section of internal operations
  // would still be named and described to the reader.
  it('drops the tags only hidden operations carried, and the groups left holding none', () => {
    const document = documentWith(
      {
        '/pets': { get: { operationId: 'list', tags: ['pets'], responses: ok } },
        '/admin': { get: { operationId: 'admin', tags: ['admin', 'audit'], 'x-internal': true, responses: ok } }
      },
      {
        tags: [
          { name: 'pets' },
          { name: 'admin', description: 'Internal admin endpoints', parent: 'operations' },
          { name: 'audit', parent: 'operations' },
          { name: 'operations', kind: 'nav' },
          { name: 'unused' }
        ],
        'x-tagGroups': [
          { name: 'Public', tags: ['pets'] },
          { name: 'Staff', tags: ['admin', 'audit'] }
        ]
      }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, unknown>;

    expect(shown.tags).to.deep.equal([{ name: 'pets' }, { name: 'unused' }]);
    expect(shown['x-tagGroups']).to.deep.equal([{ name: 'Public', tags: ['pets'] }]);
  });

  // No operation carries a group of its own, so it is only ever emptied through its children.
  it('drops a group once every tag under it has gone, and the group above that', () => {
    const document = documentWith(
      {
        '/pets': { get: { operationId: 'list', tags: ['pets'], responses: ok } },
        '/users': { get: { operationId: 'users', tags: ['Users'], 'x-internal': true, responses: ok } }
      },
      {
        tags: [
          { name: 'pets' },
          { name: 'Platform' },
          { name: 'Admin', description: 'Internal tools', parent: 'Platform' },
          { name: 'Users', parent: 'Admin' }
        ],
        'x-tagGroups': [
          { name: 'Public', tags: ['pets'] },
          { name: 'Staff', tags: ['Admin', 'Users'] }
        ]
      }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, unknown>;

    expect(shown.tags).to.deep.equal([{ name: 'pets' }]);
    expect(shown['x-tagGroups']).to.deep.equal([{ name: 'Public', tags: ['pets'] }]);
  });

  it('drops a cycle of groups, and a group under itself, that nothing staying holds up', () => {
    const document = documentWith(
      {
        '/pets': { get: { operationId: 'list', tags: ['pets'], responses: ok } },
        '/admin': { get: { operationId: 'admin', tags: ['A', 'B', 'C'], 'x-internal': true, responses: ok } }
      },
      {
        tags: [
          { name: 'pets' },
          { name: 'A', description: 'Internal tools', parent: 'B' },
          { name: 'B', parent: 'A' },
          { name: 'C', parent: 'C' }
        ]
      }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, unknown>;

    expect(shown.tags).to.deep.equal([{ name: 'pets' }]);
  });

  it('keeps a group while a tag under it stays, or a remaining operation carries it', () => {
    const document = documentWith(
      {
        '/billing': { get: { operationId: 'invoices', tags: ['Billing'], responses: ok } },
        '/refunds': { get: { operationId: 'refunds', tags: ['Refunds'], 'x-internal': true, responses: ok } },
        '/users': { get: { operationId: 'users', tags: ['Users'], 'x-internal': true, responses: ok } }
      },
      {
        tags: [
          { name: 'Billing' },
          { name: 'Refunds', parent: 'Billing' },
          { name: 'Admin' },
          { name: 'Users', parent: 'Admin' },
          { name: 'Guides', parent: 'Admin' }
        ]
      }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, unknown>;

    expect(shown.tags).to.deep.equal([{ name: 'Billing' }, { name: 'Admin' }, { name: 'Guides', parent: 'Admin' }]);
  });

  it('keeps a tag a remaining operation still carries, and one a kept tag is grouped under', () => {
    const document = documentWith(
      {
        '/pets': { get: { operationId: 'list', tags: ['pets', 'shared'], responses: ok } },
        '/admin': { get: { operationId: 'admin', tags: ['shared', 'animals'], 'x-internal': true, responses: ok } }
      },
      { tags: [{ name: 'pets', parent: 'animals' }, { name: 'shared' }, { name: 'animals' }] }
    );

    const shown = withoutInternalOperations(document) as unknown as Record<string, unknown>;

    expect(shown.tags).to.deep.equal([{ name: 'pets', parent: 'animals' }, { name: 'shared' }, { name: 'animals' }]);
  });

  it('returns the document it was given when nothing is hidden', () => {
    const plain = documentWith({
      '/pets': {
        get: { operationId: 'list', responses: ok },
        post: { operationId: 'create', deprecated: true, responses: ok }
      }
    });

    expect(withoutInternalOperations(plain)).to.equal(plain);
  });

  it('leaves the document it was given untouched', () => {
    const document = documentWith({
      '/pets': {
        get: { operationId: 'list', responses: ok },
        post: { operationId: 'create', 'x-internal': true, responses: ok }
      }
    });
    const before = JSON.stringify(document);

    withoutInternalOperations(document);

    expect(JSON.stringify(document)).to.equal(before);
  });
});

/** The section built from a real file, through the same server and bundler the site uses. */
describe('openApiSection', () => {
  let directory: string;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-section-'));
    // Referenced from the specification by relative path, so the pages are built from the
    // bundled document, with the file folded into it.
    fs.writeFileSync(
      path.join(directory, 'pet.json'),
      JSON.stringify({ Pet: { type: 'object', properties: { name: { type: 'string' } } } })
    );
    fs.writeFileSync(
      path.join(directory, 'api.json'),
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 'Pets', version: '1' },
        tags: [{ name: 'pets' }, { name: 'admin' }],
        paths: {
          '/pets': {
            get: { operationId: 'listPets', tags: ['pets'], responses: ok },
            post: { operationId: 'createPet', tags: ['pets'], deprecated: true, responses: ok }
          },
          '/pets/{id}': {
            get: {
              operationId: 'getPet',
              tags: ['pets'],
              parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
              responses: {
                200: { description: 'ok', content: { 'application/json': { schema: { $ref: './pet.json#/Pet' } } } }
              }
            }
          },
          '/internal': { get: { operationId: 'internalOp', tags: ['admin'], 'x-internal': true, responses: ok } }
        },
        webhooks: {
          petAdopted: { post: { operationId: 'petAdopted', tags: ['pets'], 'x-internal': true, responses: ok } }
        }
      })
    );
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const section = () => openApiSection('pets', path.join(directory, 'api.json'), null);

  /** Each generated file's path, with forward slashes whatever the platform joined it with. */
  const filesOf = async () => (await section()).files.map((file) => file.path.split(path.sep).join('/'));

  // No page is the whole of it: the tag that held only internal operations gets no folder
  // either, since its metadata is generated from the same document.
  it('documents deprecated operations, grouped by tag, and leaves internal ones out, folder and all', async () => {
    const files = await filesOf();

    expect(files.filter((file) => file.endsWith('.mdx'))).to.have.members([
      'api/pets/pets/listPets.mdx',
      'api/pets/pets/createPet.mdx',
      'api/pets/pets/getPet.mdx'
    ]);
    expect(files.some((file) => file.includes('/admin'))).to.be.false;
  });

  // Every page carries the bundled document for the playground, so an internal operation left
  // in it would still reach the reader.
  it('keeps the internal operations out of each page’s payload too, and its external references intact', async () => {
    const page = (await section()).files.find((file) => file.path.endsWith('getPet.mdx'));
    const bundled = (
      page?.data as { getOpenAPIPageProps: () => { payload: { bundled: Record<string, any> } } }
    ).getOpenAPIPageProps().payload.bundled;

    expect(Object.keys(bundled.paths)).to.deep.equal(['/pets', '/pets/{id}']);
    expect(bundled.webhooks ?? {}).to.not.have.property('petAdopted');
    const reference = bundled.paths['/pets/{id}'].get.responses[200].content['application/json'].schema.$ref as string;
    expect(reference).to.match(/^#\//);
    const target = reference
      .slice(2)
      .split('/')
      .reduce((node: any, key) => node?.[key], bundled);
    expect(target).to.deep.equal({ type: 'object', properties: { name: { type: 'string' } } });
  });

  const writeSpec = (paths: Record<string, unknown>, extra: Record<string, unknown>) =>
    fs.writeFileSync(
      path.join(directory, 'api.json'),
      JSON.stringify({ openapi: '3.1.0', info: { title: 'Pets', version: '1' }, paths, ...extra })
    );

  /** The message a section fails with for these paths, or undefined when it builds. */
  const failureFor = async (paths: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    writeSpec(paths, extra);
    try {
      await section();
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it('refuses two operations that share an operationId, naming both', async () => {
    expect(
      await failureFor({
        '/pets': { post: { operationId: 'createPet', tags: ['pets'], responses: ok } },
        '/cats': { post: { operationId: 'createPet', tags: ['pets'], responses: ok } }
      })
    ).to.equal(
      [
        "Two operations in 'api.json' have the same operationId 'createPet':",
        '  POST /pets',
        '  POST /cats',
        'Give each operation a unique operationId.'
      ].join('\n')
    );
  });

  // A webhook's path item is often a $ref to components/pathItems, which the page's document has to have followed.
  it('refuses two webhooks behind path-item references that share an operationId', async () => {
    const adopted = { post: { operationId: 'petEvent', tags: ['pets'], responses: ok } };
    expect(
      await failureFor(
        {},
        {
          webhooks: {
            petAdopted: { $ref: '#/components/pathItems/Adopted' },
            petBorn: { $ref: '#/components/pathItems/Born' }
          },
          components: { pathItems: { Adopted: adopted, Born: adopted } }
        }
      )
    ).to.equal(
      [
        "Two operations in 'api.json' have the same operationId 'petEvent':",
        '  POST petAdopted (webhook)',
        '  POST petBorn (webhook)',
        'Give each operation a unique operationId.'
      ].join('\n')
    );
  });

  // Without an operationId a page is named after the path, and `{id}` reads as `id`.
  it('refuses two operations without an operationId whose paths name one page', async () => {
    expect(
      await failureFor({
        '/pets/{id}': { get: { tags: ['pets'], responses: ok } },
        '/pets/id': { get: { tags: ['pets'], responses: ok } }
      })
    ).to.equal(
      [
        "Two operations in 'api.json' have no operationId, so they would be documented on the same page:",
        '  GET /pets/{id}',
        '  GET /pets/id',
        'Give each operation an operationId.'
      ].join('\n')
    );
  });

  // A webhook without an operationId is named after its slug, which can be another operation's operationId.
  it('refuses an operation and a webhook whose page names match, though only one has an operationId', async () => {
    expect(
      await failureFor(
        { '/pets': { post: { operationId: 'new-pet', tags: ['pets'], responses: ok } } },
        { webhooks: { 'New Pet': { post: { tags: ['pets'], responses: ok } } } }
      )
    ).to.equal(
      [
        "Two operations in 'api.json' would be documented on the same page:",
        '  POST /pets',
        '  POST New Pet (webhook)',
        'Give each operation an operationId that differs from the others in more than case or spacing.'
      ].join('\n')
    );
  });

  // Fumadocs writes one page for the operation however often it repeats a tag, so there is nothing to refuse.
  it('documents an operation that lists one tag twice on one page', async () => {
    expect(
      await pagesFor({ '/pets': { post: { operationId: 'createPet', tags: ['pets', 'pets'], responses: ok } } })
    ).to.deep.equal(['api/pets/pets/createPet.mdx']);
  });

  // A tag's folder is its slug, so these two tags share one; the repeated 'x' has a folder of its own.
  it('names the two tags that share the page’s folder, and no other', async () => {
    expect(
      await failureFor({
        '/pets': { post: { operationId: 'createPet', tags: ['Pet Store', 'pet-store', 'x', 'x'], responses: ok } }
      })
    ).to.equal(
      [
        "The operation POST /pets in 'api.json' lists the tags 'Pet Store' and 'pet-store', which the portal shows as one section.",
        'Rename one of them so they differ in more than case or spacing.'
      ].join('\n')
    );
  });

  // Fumadocs writes one page for the repeated 'pets', so the collision is with 'Pets', and the message names each once.
  it('names a repeated tag once, against the one it collides with', async () => {
    expect(
      await failureFor({
        '/pets': { post: { operationId: 'createPet', tags: ['pets', 'pets', 'Pets'], responses: ok } }
      })
    ).to.equal(
      [
        "The operation POST /pets in 'api.json' lists the tags 'pets' and 'Pets', which the portal shows as one section.",
        'Rename one of them so they differ in more than case or spacing.'
      ].join('\n')
    );
  });

  /** The pages a section builds for these paths. */
  const pagesFor = async (paths: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    writeSpec(paths, extra);
    return (await filesOf()).filter((file) => file.endsWith('.mdx'));
  };

  const UNSAFE_NAMES = "Some names in 'api.json' hold what the portal cannot put in a URL or a folder name:";
  const UNSAFE_FIX =
    'Remove it from each name. An operation or webhook named after its path or name needs an operationId instead.';

  it('makes a space in a tag or an operationId a hyphen, and keeps everything else that is safe', async () => {
    expect(
      await pagesFor({
        '/a': { get: { operationId: 'List All Pets', tags: ['Pet Store'], responses: ok } },
        '/b': { get: { operationId: 'GetPet', tags: ['C++ SDK'], responses: ok } },
        '/c': { get: { operationId: 'c', tags: ['Café & Bar'], responses: ok } },
        '/d': { get: { operationId: 'd', tags: ['Billing - Invoices'], responses: ok } },
        '/e': { get: { operationId: 'Advice (Under Development)', tags: ['Pet Store'], responses: ok } }
      })
    ).to.have.members([
      'api/pets/pet-store/List-All-Pets.mdx',
      'api/pets/c++-sdk/GetPet.mdx',
      'api/pets/café-&-bar/c.mdx',
      'api/pets/billing---invoices/d.mdx',
      'api/pets/pet-store/Advice-(Under-Development).mdx'
    ]);
  });

  // The prerender writes a folder per tag and per page, and Windows refuses a colon in a folder name.
  it('refuses the tags that hold what a URL or a Windows folder name cannot, naming each and what it holds', async () => {
    expect(
      await failureFor({
        '/a': { get: { operationId: 'promote', tags: ['Component: Price Points'], responses: ok } },
        '/b': { get: { operationId: 'list', tags: ['Rates 100%', 'Version 2.'], responses: ok } },
        '/c': { get: { operationId: 'c', tags: ['<Beta>', '..'], responses: ok } }
      })
    ).to.equal(
      [
        UNSAFE_NAMES,
        "  the tag 'Component: Price Points' holds ':'",
        "  the tag 'Rates 100%' holds '%'",
        "  the tag 'Version 2.' holds a trailing dot",
        "  the tag '<Beta>' holds '<', '>'",
        "  the tag '..' holds a leading dot, a trailing dot",
        UNSAFE_FIX
      ].join('\n')
    );
  });

  it('refuses the operationIds that hold what a URL or a Windows folder name cannot', async () => {
    expect(
      await failureFor({
        '/pets': {
          get: { operationId: 'pets#list', tags: ['Pets'], responses: ok },
          post: { operationId: 'pets:create', tags: ['Pets'], responses: ok }
        },
        '/pets/{id}': { put: { operationId: 'pets/update?', tags: ['Pets'], responses: ok } }
      })
    ).to.equal(
      [
        UNSAFE_NAMES,
        "  the operationId 'pets#list' of GET /pets holds '#'",
        "  the operationId 'pets:create' of POST /pets holds ':'",
        "  the operationId 'pets/update?' of PUT /pets/{id} holds '/', '?'",
        UNSAFE_FIX
      ].join('\n')
    );
  });

  // Without an operationId a page is named after its path, and a webhook's after its name.
  it('refuses an operation or webhook without an operationId whose path or name holds what a page name cannot', async () => {
    expect(
      await failureFor(
        { '/v1/{name}:cancel': { post: { tags: ['Ops'], responses: ok } } },
        { webhooks: { 'order:created': { post: { tags: ['Orders'], responses: ok } } } }
      )
    ).to.equal(
      [
        UNSAFE_NAMES,
        "  POST /v1/{name}:cancel has no operationId, and its path holds '{', '}', ':'",
        "  the webhook 'order:created' has no operationId, and its name holds ':'",
        UNSAFE_FIX
      ].join('\n')
    );
  });

  // Windows and macOS would keep two pages whose names differ only in case in one file.
  for (const [difference, first, second] of [
    ['a space for a hyphen', { operationId: 'get pet', tags: ['Pets'] }, { operationId: 'get-pet', tags: ['Pets'] }],
    [
      'case, under tags that share a folder',
      { operationId: 'List', tags: ['Pets'] },
      { operationId: 'list', tags: ['pets'] }
    ]
  ] as const) {
    it(`refuses two operationIds that differ only in ${difference}`, async () => {
      expect(
        await failureFor({
          '/a': { get: { ...first, responses: ok } },
          '/b': { get: { ...second, responses: ok } }
        })
      ).to.equal(
        [
          "Two operations in 'api.json' would be documented on the same page:",
          '  GET /a',
          '  GET /b',
          'Give each operation an operationId that differs from the others in more than case or spacing.'
        ].join('\n')
      );
    });
  }

  // As a gateway exports them: on every path, with no operationId, and here on a path no page can be named after.
  it('has no page for an OPTIONS, TRACE or QUERY operation, and no folder for a tag that holds only those', async () => {
    const bare = { responses: ok };
    writeSpec(
      {
        '/pets:batch': { post: { operationId: 'batch', tags: ['pets'], responses: ok }, options: bare },
        '/pets/{id}': { options: bare, trace: bare },
        '/pets/id': { options: bare, query: { ...bare, tags: ['searches'] } }
      },
      { webhooks: { 'pet:new': { options: bare } } }
    );

    expect(await filesOf()).to.have.members([
      'api/pets/meta.json',
      'api/pets/pets/meta.json',
      'api/pets/pets/batch.mdx'
    ]);
  });

  // Every page's payload carries the tags, so the name of a section kept from readers would reach them.
  it('leaves out of each payload a tag whose operations are all internal or have no page', async () => {
    const tagged = (tag: string, internal = false) => ({ tags: [tag], responses: ok, 'x-internal': internal });
    writeSpec(
      {
        '/pets': { get: { operationId: 'list', ...tagged('pets') } },
        '/flush': { options: tagged('Internal options', true) },
        '/admin': { get: { operationId: 'admin', ...tagged('Admin', true) }, options: tagged('Admin') }
      },
      {
        tags: [{ name: 'pets' }, { name: 'Internal options', description: 'Not for readers.' }, { name: 'Admin' }],
        'x-tagGroups': [{ name: 'Hidden', tags: ['Internal options', 'Admin'] }]
      }
    );
    const page = (await section()).files.find((file) => file.path.endsWith('list.mdx'));
    const { bundled } = (
      page?.data as { getOpenAPIPageProps: () => { payload: { bundled: Record<string, unknown> } } }
    ).getOpenAPIPageProps().payload;

    expect(bundled.tags).to.deep.equal([{ name: 'pets' }]);
    expect(bundled['x-tagGroups']).to.deep.equal([]);
  });

  // A folder has one meta, and an operation it left out would be missing from the sidebar.
  it('lists every operation of the tags that share a folder', async () => {
    const paths = {
      '/a': { get: { operationId: 'promote', tags: ['Price Points'], responses: ok } },
      '/b': { get: { operationId: 'list', tags: ['price points'], responses: ok } },
      '/c': { get: { operationId: 'tagged', tags: ['Unknown'], responses: ok } },
      '/d': { get: { operationId: 'untagged', responses: ok } }
    };
    writeSpec(paths, {});
    const metas = (await section()).files.filter((file) => file.type === 'meta');

    expect(metas.map((file) => [file.path, file.data.pages])).to.deep.equal([
      ['api/pets/meta.json', ['price-points', 'unknown']],
      ['api/pets/price-points/meta.json', ['promote', 'list']],
      ['api/pets/unknown/meta.json', ['tagged', 'untagged']]
    ]);
  });

  // A tag's folder sits in its parent's, so alike slugs under different parents never meet.
  it('builds tags that slugify alike under different parents', async () => {
    expect(
      await pagesFor(
        {
          '/a': { get: { operationId: 'a', tags: ['Rates'], responses: ok } },
          '/b': { get: { operationId: 'b', tags: ['RATES'], responses: ok } }
        },
        {
          tags: [
            { name: 'Billing' },
            { name: 'Shipping' },
            { name: 'Rates', parent: 'Billing' },
            { name: 'RATES', parent: 'Shipping' }
          ]
        }
      )
    ).to.have.members(['api/pets/billing/rates/a.mdx', 'api/pets/shipping/rates/b.mdx']);
  });
});
