import { expect } from 'chai';
import { curlSample } from '../../portal-template/src/lib/curl-sample';
import { mediaAdapters } from '../../portal-template/src/lib/media-adapters';

describe("the cURL sample's body", () => {
  // Only the names of the types count here; Fumadocs adds its own to the portal's.
  const known = { ...mediaAdapters, 'application/json': mediaAdapters['text/json'] };

  const sampleOf = (body: unknown, bodyMediaType = 'application/json') =>
    curlSample.generate(
      {
        method: 'post',
        url: 'https://example.com/pets',
        body,
        bodyMediaType,
        path: {},
        query: {},
        header: {},
        cookie: {}
      },
      { mediaAdapters: known, custom: undefined }
    );

  // Written again it could change: a long number loses its last digits, and `1.0` its zero.
  it('sends an object or an array that the example gives as JSON text as written', () => {
    const text = `{"id": 12345678901234567890, "price": 1.0, "owner": "O'Neil", "note": "$& $1"}`;
    const quoted = `-d '${text.replace("'", "'\\''")}'`;

    for (const type of ['application/json', 'application/json; charset=utf-8', 'application/vnd.pets+json']) {
      expect(sampleOf(text, type)).to.contain(quoted);
    }
    expect(sampleOf('[\n  1\n]')).to.contain("-d '[\n  1\n]'");
  });

  it('quotes any other string', () => {
    for (const text of ['Rex', '12', 'null', '{name}']) {
      expect(sampleOf(text)).to.contain(`-d '"${text}"'`);
    }
  });

  it('leaves the text of any other media type as written', () => {
    expect(sampleOf('{"name": "Rex"}', 'text/plain')).to.contain(`-d '{"name": "Rex"}'`);
  });
});
