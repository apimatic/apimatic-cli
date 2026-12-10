import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import sinon from 'sinon';
import { fixedPlace, FREE_PORT, ListenProblem } from '../../../src/infrastructure/mock/listen.js';
import { ListenHost } from '../../../src/infrastructure/mock/listen-host.js';
import { ListenRefusal } from '../../../src/infrastructure/mock/listeners.js';
import { StubDirectoryProblem, StubLoadFailure } from '../../../src/infrastructure/mock/stub-directory-service.js';
import { describeListenProblem, MockServePrompts } from '../../../src/prompts/mock/serve.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { LoggedRequest, loggedRequest } from '../../../src/types/mock/routing/request-log.js';
import { StubRouter } from '../../../src/types/mock/routing/stub-router.js';
import { listenHost } from '../../helpers/mock-http.js';
import { TestRequest } from '../../helpers/mock-requests.js';
import { oauth2Stub, stubsOf, successStub } from '../../helpers/mock-stubs.js';

/** What `say` writes to a stream, without colours, with clack's gutter removed from each line. */
function written(stream: NodeJS.WriteStream, say: () => void): string[] {
  const write = sinon.stub(stream, 'write').returns(true);
  try {
    say();
  } finally {
    write.restore();
  }
  return stripVTControlCharacters(write.args.map(([chunk]) => String(chunk)).join(''))
    .split('\n')
    .map((line) => line.slice(3))
    .filter((line) => line.length > 0);
}

describe('MockServePrompts', () => {
  const prompts = new MockServePrompts();
  const stubs = new DirectoryPath('stubs');

  describe('once the mock listens', () => {
    const lines = () => written(process.stdout, () => prompts.mockServed('http://localhost:4010', stubs, 20));

    it('prints the marker and the origin on a line of their own, for a harness to read', () => {
      expect(lines()[0]).to.equal('MOCKSERVER_URL=http://localhost:4010');
    });

    it('says where the mock runs, what it serves, where its request log is and how to stop it', () => {
      expect(lines().slice(1)).to.deep.equal([
        `The mock is running at http://localhost:4010, serving 20 stubs from '${stubs}'.`,
        'A request no stub describes is answered 418 with the difference from the closest stub.',
        'The requests it received are listed at http://localhost:4010/__admin/requests.',
        'Press CTRL+C to stop the server.'
      ]);
    });
  });

  it('counts a single stub as one', () => {
    const lines = written(process.stdout, () => prompts.mockServed('http://localhost:4010', stubs, 1));

    expect(lines[1]).to.equal(`The mock is running at http://localhost:4010, serving 1 stub from '${stubs}'.`);
  });

  describe('a stubs directory that is missing or empty', () => {
    it('warns that its stub files are generated from the source before the mock starts', () => {
      const lines = written(process.stdout, () => prompts.stubsMissing(stubs, new DirectoryPath('src')));

      expect(lines).to.deep.equal([
        "The stubs directory './stubs' is missing or empty, " +
          "so its stub files are generated from './src' before the mock starts."
      ]);
    });

    it('warns that no API specification was found to generate its stub files from, naming where it looked', () => {
      const lines = written(process.stdout, () => prompts.specificationMissing(stubs, new DirectoryPath('src')));

      expect(lines).to.deep.equal([
        "The stubs directory './stubs' is missing or empty, " +
          "and no API specification was found in './src/spec' to generate its stub files from."
      ]);
    });
  });

  describe('stub problems', () => {
    it('lists them by file, each with its stub and pointer, under their count', () => {
      const lines = written(process.stdout, () =>
        prompts.stubProblems(
          {
            kind: 'stubFiles',
            problems: [
              { file: 'a.json', path: '', message: 'Not valid JSON.' },
              {
                file: 'b.json',
                stub: 'listAccounts 200',
                path: '/0/response/status',
                message: 'Must be 200 to 599.'
              },
              { file: 'b.json', path: '/1/name', message: 'Missing.' }
            ]
          },
          stubs
        )
      );

      expect(lines).to.deep.equal([
        `3 problems in the stubs of '${stubs}'; the mock was not started.`,
        "'a.json'",
        '  Not valid JSON.',
        "'b.json'",
        '  [listAccounts 200] /0/response/status: Must be 200 to 599.',
        '  /1/name: Missing.'
      ]);
    });

    const ofTheDirectory: [string, StubDirectoryProblem, string][] = [
      ['that is not there', { kind: 'missing' }, 'The stubs directory does not exist.'],
      [
        'that is a file',
        { kind: 'notADirectory' },
        'This is a file; the stubs directory is the folder that holds the stub files.'
      ],
      [
        'that may not be listed',
        { kind: 'unreadable', reason: 'EACCES: permission denied' },
        'The stubs directory could not be read: EACCES: permission denied'
      ]
    ];

    for (const [what, problem, sentence] of ofTheDirectory) {
      it(`does not repeat a directory ${what}, and names the flags to pass`, () => {
        const lines = written(process.stdout, () => prompts.stubProblems({ kind: 'directory', problem }, stubs));

        expect(lines).to.deep.equal([
          `1 problem in the stubs of '${stubs}'; the mock was not started.`,
          sentence,
          'Pass the directory that holds your stub files as --stubs, ' +
            'or a project with an API specification as --input to have them generated.'
        ]);
      });
    }

    const ofTheSchema: [string, StubLoadFailure, string][] = [
      [
        'that could not be read',
        { kind: 'schemaUnreadable', reason: 'ENOENT: no such file' },
        '  The stub schema could not be read: ENOENT: no such file'
      ],
      [
        'that the loader refuses',
        { kind: 'schemaRefused', message: 'The stub schema is not a JSON object.' },
        '  The stub schema is not a JSON object.'
      ]
    ];

    for (const [what, failure, sentence] of ofTheSchema) {
      it(`files a schema ${what} under the schema, and names no flag, since no directory would mend it`, () => {
        const lines = written(process.stdout, () => prompts.stubProblems(failure, stubs));

        expect(lines).to.deep.equal([
          `1 problem in the stubs of '${stubs}'; the mock was not started.`,
          "'mock-stubs.schema.json'",
          sentence
        ]);
      });
    }

    it('names no flag for the problems of stub files, which another directory would not mend', () => {
      const lines = written(process.stdout, () =>
        prompts.stubProblems(
          { kind: 'stubFiles', problems: [{ file: 'a.json', path: '', message: 'Not valid JSON.' }] },
          stubs
        )
      );

      expect(lines.some((line) => line.includes('--stubs'))).to.be.false;
    });
  });

  describe('a mock that starts with no stub', () => {
    it('warns that every request is answered 418', () => {
      const lines = written(process.stdout, () => prompts.noStubsServed(stubs));

      expect(lines).to.deep.equal(["The stubs directory './stubs' holds no stubs, so every request is answered 418."]);
    });
  });

  describe('a port it could not open', () => {
    for (const [what, where, named] of [
      ['a fixed origin', fixedPlace(ListenHost.localhost, 4010), 'http://localhost:4010'],
      ['an IPv6 origin, in brackets', fixedPlace(listenHost('::1'), 4010), 'http://[::1]:4010'],
      ['a free port', FREE_PORT, 'a free port on localhost']
    ] as const) {
      it(`names ${what}, the reason and the flag that chooses another port`, () => {
        const lines = written(process.stdout, () => prompts.notListening(where, { kind: 'portInUse' }));

        expect(lines).to.deep.equal([
          `The mock could not start on ${named}: the port is already in use.`,
          'Pass another --port, or --port=0 for a free one.'
        ]);
      });
    }

    const refusals: [string, ListenRefusal, string][] = [
      [
        'something that answers on the IPv4 loopback',
        { kind: 'portAnswered', at: listenHost('127.0.0.1'), port: 4010 },
        'the port is already in use (something answers at 127.0.0.1:4010)'
      ],
      [
        'something that answers on the IPv6 loopback, in brackets',
        { kind: 'portAnswered', at: listenHost('::1'), port: 4010 },
        'the port is already in use (something answers at [::1]:4010)'
      ],
      ['a port it may not open', { kind: 'notAllowed' }, 'this process is not allowed to listen on the port'],
      [
        'an address the machine lacks',
        { kind: 'addressMissing', address: listenHost('192.0.2.1') },
        'this machine has no address 192.0.2.1'
      ],
      [
        'an IPv6 address the machine lacks, as it was bound',
        { kind: 'addressMissing', address: listenHost('[2001:DB8::1]') },
        'this machine has no address 2001:db8::1'
      ],
      ['any other refusal, in the words of the system', { kind: 'other', message: 'listen EINVAL' }, 'listen EINVAL']
    ];

    for (const [what, refusal, reason] of refusals) {
      it(`gives ${what} as the reason`, () => {
        const lines = written(process.stdout, () =>
          prompts.notListening(fixedPlace(ListenHost.localhost, 4010), refusal)
        );

        expect(lines[0]).to.equal(`The mock could not start on http://localhost:4010: ${reason}.`);
      });
    }
  });

  describe('a host or port the flags could not name a place with', () => {
    const problems: [string, ListenProblem, string][] = [
      [
        'a host that is no address, as it was typed',
        { kind: 'notAnAddress', written: '[::1]:80' },
        "'[::1]:80' is neither localhost nor an IP address."
      ],
      [
        'an address with a zone index, as it was typed',
        { kind: 'zoneIndex', written: '[fe80::1%1]' },
        "'[fe80::1%1]' has a zone index, which the mock's URL could not carry; give an IPv6 address without one."
      ],
      [
        'port 0 on a host other than localhost',
        { kind: 'freePortOffLocalhost', host: listenHost('[::1]') },
        'The host ::1 needs a port other than 0: a free port is found on localhost alone.'
      ]
    ];

    for (const [what, problem, sentence] of problems) {
      it(`says what is wrong with ${what}, in plain text for oclif to print`, () => {
        expect(describeListenProblem(problem)).to.equal(sentence);
      });
    }
  });

  describe('a request, when verbose', () => {
    const router = new StubRouter(stubsOf({ 'a.json': successStub({ name: 'the stub' }), 'b.json': oauth2Stub() }));
    const logged = (request: TestRequest): LoggedRequest => {
      const model = request.build();
      return loggedRequest(model, router.decide(model));
    };
    const token = TestRequest.post('/oauth2/token').form(
      ['grant_type', 'client_credentials'],
      ['client_id', 'c'],
      ['client_secret', 's']
    );

    for (const [what, request, line] of [
      ['the stub that answered', TestRequest.get('/v1/x'), 'GET /v1/x -> 200 the stub'],
      [
        'the summary of a miss',
        TestRequest.get('/v1/y').query('q', '1'),
        "GET /v1/y?q=1 -> 418 closest 'the stub': path: expected /v1/x, got /v1/y; " +
          'query q: expected absent (not a parameter of this stub), got 1'
      ],
      ['the OAuth2 server for an answer of its own', token, 'POST /oauth2/token -> 200 OAuth2 server']
    ] as const) {
      it(`is written on one line with its status and ${what}`, () => {
        const lines = written(process.stderr, () => prompts.requestServed(logged(request)));

        expect(lines).to.deep.equal([line]);
      });
    }

    it('goes to stderr, so stdout carries only what a harness reads', () => {
      const lines = written(process.stdout, () =>
        written(process.stderr, () => prompts.requestServed(logged(TestRequest.get('/v1/x'))))
      );

      expect(lines).to.deep.equal([]);
    });
  });
});
