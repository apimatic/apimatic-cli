import fs from 'fs';
import path from 'path';
import Ajv from 'ajv';
import { expect } from 'chai';
import {
  APIMATIC_SCHEMA_URL,
  ApimaticConfigDocument,
  SCHEMA_VERSION
} from '../../../src/types/apimatic-config/document';
import { COLOR_MODES } from '../../../src/types/portal/config/brand-config';
import { SCRIPT_CATEGORIES } from '../../../src/types/portal/config/script';
import { PortalConfig } from '../../../src/types/portal/portal-config';
import { PortalLanguages } from '../../../src/types/portal/portal-languages';
import { AVAILABLE_LANGUAGES, Language } from '../../../src/types/sdk/generate';
import { buildLanguageEntry } from '../../../src/types/apimatic-config/languages-block';
import { PackageConfigurationForLanguage } from '../../../src/types/publish/package-settings-configuration';
import { SemVersion } from '../../../src/types/publish/version';

/** As much of a schema object as the walks below read. */
interface SchemaNode {
  properties?: Record<string, SchemaNode & { default?: unknown }>;
}

const repositoryRoot = process.cwd();
const schema = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'apimatic.schema.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));

describe('apimatic.schema.json', () => {
  // Strict mode refuses unknown keywords and loose types, so a typo in the schema fails here
  // rather than silently validating nothing in an editor. `doNotSuggest` is VS Code's: it keeps
  // a setting out of the editor's suggestions, and validation ignores it.
  const ajv = new Ajv({ allErrors: true, strict: true, keywords: ['doNotSuggest'] });
  const validate = ajv.compile(schema);

  /** Whether the schema accepts a whole file, with its complaints when it does not. */
  const schemaVerdict = (file: unknown): { valid: boolean; errors: string } => {
    const valid = validate(file) === true;
    return { valid, errors: valid ? '' : ajv.errorsText(validate.errors) };
  };

  const suggested = { name: 'Spec Title', description: null };

  /** What the portal commands make of a block, name requirement aside: the schema cannot count specs. */
  const portalAccepts = (block: unknown): boolean =>
    PortalConfig.fromBlock(JSON.parse(JSON.stringify(block)), suggested).isOk();

  /** What the portal commands make of a languages block, read through the document as they read it. */
  const languagesAccepted = (languages: unknown): boolean => {
    const document = ApimaticConfigDocument.parse(JSON.stringify({ languages }))._unsafeUnwrap();
    return PortalLanguages.fromBlock(document.languages(), document.findingsFor('languages')).isOk();
  };

  it('is published with the package, at the address the CLI names', () => {
    expect(manifest.files).to.include('/apimatic.schema.json');
    expect(schema.$id).to.equal(APIMATIC_SCHEMA_URL);
  });

  it('accepts the schema version the CLI reads, and no other', () => {
    expect(schema.properties.schemaVersion.const).to.equal(SCHEMA_VERSION);
  });

  // White labelling is not advertised: an editor accepts it without offering it.
  it('keeps white labelling out of an editor’s suggestions', () => {
    expect(schema.definitions.portal.properties.brand.properties.whiteLabel.doNotSuggest).to.be.true;
  });

  describe('offers exactly the values the parsers accept', () => {
    const portal = schema.definitions.portal.properties;
    const brand = portal.brand.properties;

    const cases: [string, unknown, readonly string[]][] = [
      ['brand.colorMode', brand.colorMode.enum, COLOR_MODES],
      ["a script's category", portal.scripts.items.properties.category.enum, SCRIPT_CATEGORIES],
      ['languages', schema.definitions.languages.propertyNames.enum, AVAILABLE_LANGUAGES]
    ];

    for (const [setting, offered, accepted] of cases) {
      it(`for ${setting}`, () => {
        expect(offered).to.deep.equal([...accepted]);
      });
    }

    // The schema declares what the CLI can write, so a language joining `CODEGEN_OPTIONS` fails
    // here until its entry is declared, rather than in the editor of whoever publishes it first.
    it('with an entry for every language the CLI can generate, and no other', () => {
      expect(Object.keys(schema.definitions.languages.properties)).to.have.members([...AVAILABLE_LANGUAGES]);
    });
  });

  describe('agrees with the parser on the portal block', () => {
    const valid: [string, object][] = [
      ['an empty block', {}],
      ['the block quickstart writes', PortalConfig.scaffolded({ name: 'Calc', description: 'Adds.' }).toJSON()],
      [
        'every setting at once',
        {
          site: { name: 'Calc', url: 'https://docs.test/', description: '' },
          brand: {
            logo: { light: 'static/light.svg', dark: '.\\static\\dark.svg' },
            favicon: './static/favicon.ico',
            colors: { primary: { light: '#1d4ed8', dark: '#93c5fd' } },
            colorMode: 'dark',
            header: 'components/header.html',
            footer: 'components/footer.html',
            whiteLabel: true
          },
          navigation: {
            links: [
              { label: 'Status', url: 'https://status.test' },
              { label: 'Home', url: '/' }
            ],
            showLogoAndName: false
          },
          ai: { pageActions: false },
          insights: {
            analytics: {
              googleTagManager: { containerId: 'GTM-ABC123', environment: { auth: 'abc', preview: 'env-3' } },
              googleAnalytics: { measurementId: 'G-ABC123' },
              googleConsentMode: { default: 'denied' },
              keepQueryParams: ['campaign_id']
            },
            feedback: { question: 'Did this page help?', maxLength: 255 }
          },
          seo: { googleSiteVerification: 'abc' },
          scripts: [
            { src: 'https://cdn.example.com/widget.js', category: 'necessary' },
            { src: '.\\static\\js\\widget.js', category: 'analytics' }
          ]
        }
      ],
      ['an address with a port', { site: { url: 'https://docs.example.com:8443' } }],
      ['an address with a path', { site: { url: 'https://x.test/docs' } }],
      ['an address with a path and a trailing slash', { site: { url: 'https://x.test/docs/ ' } }],
      ['an address with a deeper path in any case', { site: { url: 'HTTPS://x.test/Docs/v2.1/api_ref~x-y' } }],
      ['an address with a path of dots alone', { site: { url: 'https://x.test/...' } }],
      ['an address whose path ends in a version', { site: { url: 'https://x.test/docs/v1.0' } }],
      ['an address whose path only starts like a page', { site: { url: 'https://x.test/docs.htmlx' } }],
      ['one logo for both modes', { brand: { logo: 'static/images/logo.png' } }],
      ['a logo path with its dots inside a name', { brand: { logo: 'static/..hidden/logo.png' } }],
      ['a logo at an address', { brand: { logo: 'https://cdn.example.com/brand/logo.svg' } }],
      ['a logo address in capitals, with a query', { brand: { logo: 'HTTPS://CDN.Example.com/logo.svg?v=2' } }],
      [
        'a logo with a file for one mode and an address for the other',
        { brand: { logo: { light: 'static/logo-light.svg', dark: 'https://cdn.example.com/logo-dark.svg' } } }
      ],
      ['a favicon at an address', { brand: { favicon: 'https://cdn.example.com/favicon.ico?v=3' } }],
      [
        'a logo address with an @ in its path',
        { brand: { logo: 'https://cdn.jsdelivr.net/npm/brand@1.2.0/logo.svg' } }
      ],
      ['a logo address with an @ in its query', { brand: { logo: 'https://cdn.example.com/logo.png?by=a@b' } }],
      ['a three-digit hex primary', { brand: { colors: { primary: ' #FFF ' } } }],
      ...['header', 'footer'].flatMap((part): [string, object][] => [
        [`a ${part} file in a folder of src`, { brand: { [part]: `components/${part}.html` } }],
        [`a ${part} file at the top of src`, { brand: { [part]: `${part}.html` } }],
        [
          `a ${part} path written with backslashes, a leading dot and spaces around it`,
          { brand: { [part]: ` .\\components\\${part}.html ` } }
        ],
        [`a ${part} file whose extension is in capitals`, { brand: { [part]: 'components/Part.HTML' } }],
        [`a ${part} in a folder that only starts like static`, { brand: { [part]: 'statics/part.html' } }],
        [`a ${part} in a folder with a space in its name`, { brand: { [part]: 'my parts/part.html' } }]
      ]),
      [
        'a header and a footer in one file',
        { brand: { header: 'components/part.html', footer: 'components/part.html' } }
      ],
      ['a link with an http address', { navigation: { links: [{ label: 'Old', url: 'http://old.test/docs' }] } }],
      ['a link with a query and a fragment', { navigation: { links: [{ label: 'Tab', url: '/start?tab=1#top' }] } }],
      ['a link through a parent segment', { navigation: { links: [{ label: 'Start', url: '/guides/../start' }] } }],
      ['the bar without its logo and name', { navigation: { showLogoAndName: false } }],
      ['a white-labelled portal', { brand: { whiteLabel: true } }],
      ['a portal that keeps "Built with APIMatic", said outright', { brand: { whiteLabel: false } }],
      ['the bar with its logo and name, said outright', { navigation: { showLogoAndName: true } }],
      ['a link with two slashes in its query', { navigation: { links: [{ label: 'Next', url: '/start?next=//x' }] } }],
      ['a context plugin hosted elsewhere', { pluginUrl: 'https://plugins.acme.test/calc.zip?v=2' }],
      ['a plugin address with several query parameters', { pluginUrl: 'https://s3.test/calc.zip?a=1&b=2' }],
      ['a GTM container', { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123' } } } }],
      [
        'a GTM container with an environment',
        {
          insights: {
            analytics: {
              googleTagManager: { containerId: 'GTM-ABC123', environment: { auth: 'abc', preview: 'env-3' } }
            }
          }
        }
      ],
      ['a GA4 stream', { insights: { analytics: { googleAnalytics: { measurementId: 'G-ABC123' } } } }],
      [
        'both vendors, with spaces around the IDs',
        {
          insights: {
            analytics: {
              googleTagManager: { containerId: ' GTM-ABC123 ' },
              googleAnalytics: { measurementId: ' G-ABC123 ' }
            }
          }
        }
      ],
      ['a kept query parameter name', { insights: { analytics: { keepQueryParams: ['campaign_id'] } } }],
      [
        'a consent mode that starts as denied',
        { insights: { analytics: { googleConsentMode: { default: 'denied' } } } }
      ],
      ['an empty insights block', { insights: {} }],
      ['feedback turned off', { insights: { feedback: false } }],
      [
        'feedback turned off beside a vendor',
        { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123' } }, feedback: false } }
      ],
      [
        'a feedback question beside a GTM container',
        {
          insights: {
            analytics: { googleTagManager: { containerId: 'GTM-ABC123' } },
            feedback: { question: 'Did this page help?' }
          }
        }
      ],
      [
        'a feedback question beside a GA4 stream',
        {
          insights: {
            analytics: { googleAnalytics: { measurementId: 'G-ABC123' } },
            feedback: { question: ' Did this page help? ' }
          }
        }
      ],
      ...[1, 255, 750].map((maxLength): [string, object] => [
        `a feedback comment limit of ${maxLength}`,
        {
          insights: {
            analytics: { googleTagManager: { containerId: 'GTM-ABC123' } },
            feedback: { question: 'Did this page help?', maxLength }
          }
        }
      ]),
      ['an empty analytics block', { insights: { analytics: {} } }],
      ['a verification value', { seo: { googleSiteVerification: 'abc_123-XYZ' } }],
      // The vendors' formats are theirs to check, so each ID and value is any non-blank string.
      ['a lowercase container ID', { insights: { analytics: { googleTagManager: { containerId: 'gtm-abc123' } } } }],
      [
        'an environment value with a space, and a preview without env-',
        {
          insights: {
            analytics: { googleTagManager: { containerId: 'GTM-1', environment: { auth: 'a b', preview: '3' } } }
          }
        }
      ],
      [
        'a Universal Analytics ID as the measurement ID',
        { insights: { analytics: { googleAnalytics: { measurementId: 'UA-1' } } } }
      ],
      [
        'a kept name with a space, and an OAuth answer name',
        { insights: { analytics: { keepQueryParams: ['a b', 'code'] } } }
      ],
      ['an empty list of kept names', { insights: { analytics: { keepQueryParams: [] } } }],
      ['a verification value with a space', { seo: { googleSiteVerification: 'abc 123' } }],
      ['a script at an address', { scripts: [{ src: 'https://cdn.example.com/widget.js', category: 'analytics' }] }],
      [
        'a script address in capitals, with a query',
        { scripts: [{ src: 'HTTPS://CDN.Example.com/widget.js?v=2', category: 'analytics' }] }
      ],
      ['a script file in the static directory', { scripts: [{ src: 'static/js/widget.js', category: 'analytics' }] }],
      [
        'a script address with a backslash in its path',
        { scripts: [{ src: 'https://cdn.example.com/js\\widget.js', category: 'analytics' }] }
      ],
      [
        'a script file written with backslashes and spaces around it',
        { scripts: [{ src: ' .\\static\\js\\widget.js ', category: 'analytics' }] }
      ],
      ...SCRIPT_CATEGORIES.map((category): [string, object] => [
        `a script whose category is ${category}`,
        { scripts: [{ src: 'static/js/widget.js', category }] }
      ]),
      ['an empty list of scripts', { scripts: [] }]
    ];

    const invalid: [string, object][] = [
      ['an unknown namespace', { theme: {} }],
      ['a key from the flat block', { title: 'Calc' }],
      ['a namespace that is not an object', { site: 'Calc' }],
      ['an empty name', { site: { name: '' } }],
      ['a blank name', { site: { name: '   ' } }],
      ['a name that is not a string', { site: { name: 7 } }],
      ['an unknown site key', { site: { title: 'Calc' } }],
      ['an address with a query', { site: { url: 'https://x.test/?a=1' } }],
      ['an address with an empty query', { site: { url: 'https://x.test/docs?' } }],
      ['an address with a fragment', { site: { url: 'https://x.test/#top' } }],
      ['an address with an empty fragment', { site: { url: 'https://x.test/docs#' } }],
      ['an address with a backslash in its path', { site: { url: 'https://x.test/docs\\guides' } }],
      ['an address with a backslash for its path', { site: { url: 'https://x.test\\docs' } }],
      ['an address with a dot segment', { site: { url: 'https://x.test/docs/.' } }],
      ['an address with a parent segment', { site: { url: 'https://x.test/docs/..' } }],
      ['an address with a dot segment before trailing space', { site: { url: 'https://x.test/docs/. ' } }],
      ['an address with an empty segment', { site: { url: 'https://x.test/docs//x' } }],
      ['an address whose path starts with two slashes', { site: { url: 'https://x.test//docs' } }],
      ['an address with an encoded path', { site: { url: 'https://x.test/my%20docs' } }],
      ['an address with a space in its path', { site: { url: 'https://x.test/my docs' } }],
      ['an address that is not http', { site: { url: 'ftp://x.test' } }],
      ['an address without a scheme', { site: { url: 'x.test' } }],
      ['an address without a host before its path', { site: { url: 'https:///x.test/docs' } }],
      ['an address with a tab in its host', { site: { url: 'https://x\t.test/docs' } }],
      ['an address naming a page', { site: { url: 'https://x.test/docs/index.html' } }],
      ['an address naming a page in capitals, with a trailing slash', { site: { url: 'https://x.test/INDEX.HTM/ ' } }],
      ['a description that is not a string', { site: { description: 5 } }],
      ['a logo outside static', { brand: { logo: 'images/logo.png' } }],
      ['the static directory itself', { brand: { logo: 'static/' } }],
      ['a logo escaping static', { brand: { logo: 'static/../secret.png' } }],
      ['a logo path with a name missing', { brand: { logo: 'static//logo.png' } }],
      ['a logo path with a name missing between backslashes', { brand: { logo: 'static\\\\logo.png' } }],
      ['a logo path through the directory it names', { brand: { logo: 'static/./logo.png' } }],
      ['a logo path to a directory', { brand: { logo: 'static/images/' } }],
      ['a logo path with a blank name in it', { brand: { logo: 'static/ /logo.png' } }],
      ['an empty logo', { brand: { logo: '' } }],
      ['a logo that is a number', { brand: { logo: 7 } }],
      ['a logo pair missing a mode', { brand: { logo: { light: 'static/a.svg' } } }],
      [
        'a logo pair with an unknown key',
        { brand: { logo: { light: 'static/a.svg', dark: 'static/b.svg', auto: 'x' } } }
      ],
      ['a logo at an http address', { brand: { logo: 'http://cdn.example.com/logo.png' } }],
      ['a logo address without its scheme', { brand: { logo: '//cdn.example.com/logo.png' } }],
      ['a logo address without the slashes of its scheme', { brand: { logo: 'https:cdn.example.com/logo.png' } }],
      ['a logo address without a host', { brand: { logo: 'https:///logo.png' } }],
      ['a logo address with a space in it', { brand: { logo: 'https://cdn.example.com/my logo.png' } }],
      ['a logo address after a space', { brand: { logo: ' https://cdn.example.com/logo.png' } }],
      [
        'a logo pair with an http address for one mode',
        { brand: { logo: { light: 'static/a.svg', dark: 'http://cdn.example.com/b.svg' } } }
      ],
      ['a favicon outside static', { brand: { favicon: 'favicon.ico' } }],
      ['a favicon at an http address', { brand: { favicon: 'http://cdn.example.com/favicon.ico' } }],
      [
        'a logo address with a user name and password',
        { brand: { logo: 'https://user:s3cret@cdn.example.com/a.png' } }
      ],
      ['a logo address with a user name alone', { brand: { logo: 'https://token@cdn.example.com/a.png' } }],
      ['a logo address with an empty user name', { brand: { logo: 'https://@cdn.example.com/a.png' } }],
      [
        'a logo pair with a password in one mode',
        { brand: { logo: { light: 'static/a.svg', dark: 'https://u:p@cdn.example.com/b.svg' } } }
      ],
      ['a favicon address with a password', { brand: { favicon: 'https://u:p@cdn.example.com/favicon.ico' } }],
      ['a named colour', { brand: { colors: { primary: 'blue' } } }],
      ['an oklch colour', { brand: { colors: { primary: 'oklch(0.5 0.2 240)' } } }],
      ['a four-digit hex colour', { brand: { colors: { primary: '#fffa' } } }],
      ['an eight-digit hex colour', { brand: { colors: { primary: '#1D4ED8cc' } } }],
      ['an rgb colour', { brand: { colors: { primary: 'rgb(29 78 216)' } } }],
      ['an hsl colour', { brand: { colors: { primary: 'hsl(221, 83%, 53%)' } } }],
      ['an unknown colour key', { brand: { colors: { accent: '#fff' } } }],
      ['an unknown colour mode', { brand: { colorMode: 'auto' } }],
      ...['header', 'footer'].flatMap((part): [string, object][] => [
        [`a ${part} that is a number`, { brand: { [part]: 7 } }],
        [`an empty ${part}`, { brand: { [part]: '' } }],
        [`a blank ${part}`, { brand: { [part]: '   ' } }],
        [`a ${part} inside static`, { brand: { [part]: 'static/part.html' } }],
        // Windows and macOS open `Static/` as `static/`, so the folders are refused in any case.
        [`a ${part} inside static, written with a capital`, { brand: { [part]: 'Static/part.html' } }],
        [`a ${part} inside spec, written in capitals`, { brand: { [part]: 'SPEC\\x.html' } }],
        [`a ${part} inside content, written with a capital`, { brand: { [part]: './Content/x.html' } }],
        [`a ${part} inside static, past a leading dot`, { brand: { [part]: './static/part.html' } }],
        // The parser trims before it looks, so the pattern must not take a leading space for part of a folder's name.
        [`a ${part} inside static, past a leading space`, { brand: { [part]: ' static/part.html' } }],
        [`a ${part} inside static, past a leading space and dot`, { brand: { [part]: ' ./static/part.html' } }],
        [`a ${part} inside content, past a leading tab`, { brand: { [part]: '\tcontent\\x.html' } }],
        [`a ${part} that leaves src, past a leading space`, { brand: { [part]: ' ../part.html' } }],
        [`a ${part} inside spec`, { brand: { [part]: 'spec\\x.html' } }],
        [`a ${part} inside content`, { brand: { [part]: 'content/x.html' } }],
        [`a ${part} that leaves src`, { brand: { [part]: '../part.html' } }],
        // Written from the project rather than from src, it names `src/src/…`.
        [`a ${part} written with src in front`, { brand: { [part]: 'src/components/part.html' } }],
        [`a ${part} written with Src in front, past a leading dot`, { brand: { [part]: './Src\\part.html' } }],
        [
          `a ${part} that reaches static through a parent segment`,
          { brand: { [part]: 'components/../static/x.html' } }
        ],
        [`a ${part} path through the directory it names`, { brand: { [part]: 'components/./part.html' } }],
        [`a ${part} path from the root of the disk`, { brand: { [part]: '/components/part.html' } }],
        [`a ${part} path with a drive`, { brand: { [part]: 'C:\\site\\part.html' } }],
        [`a ${part} path with a drive and no folder`, { brand: { [part]: 'C:part.html' } }],
        [`a ${part} that is not an .html file`, { brand: { [part]: 'components/part.htm' } }],
        [`a ${part} path with a name missing`, { brand: { [part]: 'components//part.html' } }],
        [`a ${part} path with a blank name in it`, { brand: { [part]: 'components/ /part.html' } }],
        [`a ${part} path to a directory`, { brand: { [part]: 'components/' } }]
      ]),
      ['links that are not a list', { navigation: { links: {} } }],
      ['a link that is a string', { navigation: { links: ['Status'] } }],
      ['a link without an address', { navigation: { links: [{ label: 'x' }] } }],
      ['a mailto link', { navigation: { links: [{ label: 'x', url: 'mailto:docs@example.com' }] } }],
      ['a relative link', { navigation: { links: [{ label: 'x', url: 'docs/x' }] } }],
      ['a javascript link', { navigation: { links: [{ label: 'x', url: 'javascript:alert(1)' }] } }],
      ['a protocol-relative link', { navigation: { links: [{ label: 'x', url: '//example.com' }] } }],
      [
        'a link to another host through a backslash',
        { navigation: { links: [{ label: 'x', url: '/\\example.com' }] } }
      ],
      ['a link to another host through a tab', { navigation: { links: [{ label: 'x', url: '/\t/example.com' }] } }],
      ['a link with an empty segment', { navigation: { links: [{ label: 'x', url: '/docs//page' }] } }],
      [
        'a link to another host past a dot segment',
        { navigation: { links: [{ label: 'x', url: '/.//example.com' }] } }
      ],
      [
        'a link to another host past a parent segment',
        { navigation: { links: [{ label: 'x', url: '/..//example.com' }] } }
      ],
      [
        'a link to another host past an encoded dot segment',
        { navigation: { links: [{ label: 'x', url: '/%2e//example.com' }] } }
      ],
      [
        'a link to another host past a page it leaves',
        { navigation: { links: [{ label: 'x', url: '/docs/..//example.com' }] } }
      ],
      [
        'a link to another host past a dot segment and a tab',
        { navigation: { links: [{ label: 'x', url: '/.\t//example.com' }] } }
      ],
      [
        'a link without the slashes of its scheme',
        { navigation: { links: [{ label: 'x', url: 'https:example.com' }] } }
      ],
      ['an address without the slashes of its scheme', { site: { url: 'https:x.test' } }],
      ['an empty link', { navigation: { links: [{ label: 'x', url: '' }] } }],
      ['a blank link label', { navigation: { links: [{ label: ' ', url: '/' }] } }],
      ['a link with an unknown key', { navigation: { links: [{ label: 'x', url: '/', icon: 'x' }] } }],
      ['page actions that are not a boolean', { ai: { pageActions: 'no' } }],
      ['a logo-and-name switch written as a string', { navigation: { showLogoAndName: 'false' } }],
      ['a logo-and-name switch written as a number', { navigation: { showLogoAndName: 0 } }],
      ['a white-label switch written as a string', { brand: { whiteLabel: 'true' } }],
      ['a white-label switch written as a number', { brand: { whiteLabel: 1 } }],
      ['a plugin address over http', { pluginUrl: 'http://plugins.acme.test/calc.zip' }],
      ['a plugin address on the portal itself', { pluginUrl: '/__downloads/plugin.zip' }],
      ['a plugin address without a host', { pluginUrl: 'https://' }],
      ['a plugin address without a host before its path', { pluginUrl: 'https:///plugins.acme.test/calc.zip' }],
      ['a plugin address with a backslash for its host', { pluginUrl: 'https://\\plugins.acme.test/calc.zip' }],
      ['a plugin address that is not a string', { pluginUrl: 7 }],
      ['a plugin address with a space', { pluginUrl: 'https://plugins.acme.test/my plugin.zip' }],
      ['a plugin address with trailing whitespace', { pluginUrl: 'https://plugins.acme.test/calc.zip ' }],
      ['insights that is not an object', { insights: 'GTM-ABC123' }],
      ['an unknown insights key', { insights: { tracking: {} } }],
      ['analytics that is not an object', { insights: { analytics: 'GTM-ABC123' } }],
      ['an unknown vendor', { insights: { analytics: { posthog: {} } } }],
      ['a bare container ID', { insights: { analytics: { googleTagManager: 'GTM-ABC123' } } }],
      ['a GTM block without its ID', { insights: { analytics: { googleTagManager: {} } } }],
      ['a blank container ID', { insights: { analytics: { googleTagManager: { containerId: ' ' } } } }],
      [
        'a key beside the container ID',
        { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123', serverUrl: 'x' } } } }
      ],
      [
        'an environment that is not an object',
        { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment: 'env-3' } } } }
      ],
      [
        'an environment without its preview',
        { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment: { auth: 'abc' } } } } }
      ],
      ['a GA4 block without its ID', { insights: { analytics: { googleAnalytics: {} } } }],
      ['a measurement ID that is not a string', { insights: { analytics: { googleAnalytics: { measurementId: 7 } } } }],
      ['kept names that are not a list', { insights: { analytics: { keepQueryParams: 'campaign_id' } } }],
      ['a kept name that is not a string', { insights: { analytics: { keepQueryParams: [1] } } }],
      ['seo that is not an object', { seo: 'abc' }],
      ['analytics that is null', { insights: { analytics: null } }],
      [
        'an environment without its auth',
        {
          insights: {
            analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment: { preview: 'env-3' } } }
          }
        }
      ],
      [
        'a GA4 block with a key beside the ID',
        { insights: { analytics: { googleAnalytics: { measurementId: 'G-ABC123', debug: true } } } }
      ],
      ['a blank kept name', { insights: { analytics: { keepQueryParams: [' '] } } }],
      ['a consent mode that is a bare word', { insights: { analytics: { googleConsentMode: 'denied' } } }],
      ['a consent mode without its default', { insights: { analytics: { googleConsentMode: {} } } }],
      [
        'a consent mode that starts as granted',
        { insights: { analytics: { googleConsentMode: { default: 'granted' } } } }
      ],
      [
        'a consent mode with an unknown key',
        { insights: { analytics: { googleConsentMode: { default: 'denied', region: ['DE'] } } } }
      ],
      ['the events switched off in the file', { insights: { analytics: { events: 'off' } } }],
      ...(
        [
          ['feedback switched on with true', true],
          ['feedback that is a bare question', 'Was this page helpful?'],
          ['feedback that is null', null],
          ['feedback that is a number', 750],
          ['feedback that is a list', [{ question: 'Did this page help?' }]],
          ['a feedback block without its question', {}],
          ['a blank feedback question', { question: ' ' }],
          ['a feedback question that is not a string', { question: 7 }],
          ['a feedback block with a switch', { question: 'Did this page help?', enabled: true }],
          ['a feedback comment limit of 0', { question: 'Did this page help?', maxLength: 0 }],
          ['a feedback comment limit of 751', { question: 'Did this page help?', maxLength: 751 }],
          ['a feedback comment limit that is not whole', { question: 'Did this page help?', maxLength: 1.5 }],
          ['a feedback comment limit below zero', { question: 'Did this page help?', maxLength: -255 }],
          ['a feedback comment limit in quotes', { question: 'Did this page help?', maxLength: '255' }],
          ['a feedback comment limit that is null', { question: 'Did this page help?', maxLength: null }],
          ['a feedback comment limit without a question', { maxLength: 255 }]
        ] as [string, unknown][]
      ).map(([label, feedback]): [string, object] => [
        label,
        { insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123' } }, feedback } }
      ]),
      // Its answers are reported to Google Tag Manager and Google Analytics, and to nothing else.
      ['a feedback question with no analytics block', { insights: { feedback: { question: 'Did this page help?' } } }],
      [
        'a feedback question beside an empty analytics block',
        { insights: { analytics: {}, feedback: { question: 'Did this page help?' } } }
      ],
      [
        'a feedback question beside a consent mode and a kept name alone',
        {
          insights: {
            analytics: { googleConsentMode: { default: 'denied' }, keepQueryParams: ['campaign_id'] },
            feedback: { question: 'Did this page help?' }
          }
        }
      ],
      [
        'a feedback question beside a listed script alone',
        {
          insights: { feedback: { question: 'Did this page help?' } },
          scripts: [{ src: 'https://cdn.example.com/widget.js', category: 'analytics' }]
        }
      ],
      ['an unknown seo key', { seo: { foo: 1 } }],
      ['a blank verification value', { seo: { googleSiteVerification: ' ' } }],
      ['scripts that are not a list', { scripts: { src: 'https://cdn.example.com/widget.js' } }],
      ['a script that is a bare address', { scripts: ['https://cdn.example.com/widget.js'] }],
      ['a script without src', { scripts: [{ category: 'necessary' }] }],
      ['a script without a category', { scripts: [{ src: 'static/js/widget.js' }] }],
      [
        'a script at an http address',
        { scripts: [{ src: 'http://cdn.example.com/widget.js', category: 'analytics' }] }
      ],
      [
        'a script address with a space',
        { scripts: [{ src: 'https://cdn.example.com/my widget.js', category: 'analytics' }] }
      ],
      ['a script address without a host', { scripts: [{ src: 'https://', category: 'analytics' }] }],
      [
        'a script address with a backslash where its host should be',
        { scripts: [{ src: 'https://\\cdn.example.com/widget.js', category: 'analytics' }] }
      ],
      [
        'a script address with a backslash in its host',
        { scripts: [{ src: 'https://cdn.example.com\\widget.js', category: 'analytics' }] }
      ],
      [
        'a script address without a host before its path',
        { scripts: [{ src: 'https:///cdn.example.com/widget.js', category: 'analytics' }] }
      ],
      ['a script address that is only a query', { scripts: [{ src: 'https://?widget.js', category: 'analytics' }] }],
      [
        'a protocol-relative script address',
        { scripts: [{ src: '//cdn.example.com/widget.js', category: 'analytics' }] }
      ],
      ['a script file outside the static directory', { scripts: [{ src: 'js/widget.js', category: 'analytics' }] }],
      [
        'a script file that leaves the static directory',
        { scripts: [{ src: 'static/../widget.js', category: 'analytics' }] }
      ],
      ['a blank script src', { scripts: [{ src: ' ', category: 'analytics' }] }],
      ['an unknown script category', { scripts: [{ src: 'static/js/widget.js', category: 'essential' }] }],
      // Neither is a setting in this release.
      [
        'a script with attributes',
        { scripts: [{ src: 'static/js/widget.js', category: 'analytics', attributes: { 'data-site': 'acme' } }] }
      ],
      [
        'a script with integrity',
        { scripts: [{ src: 'https://cdn.example.com/widget.js', category: 'analytics', integrity: 'sha384-abc' }] }
      ]
    ];

    for (const [label, block] of valid) {
      it(`accepts ${label}`, () => {
        expect(portalAccepts(block), 'parser').to.be.true;
        const verdict = schemaVerdict({ portal: block });
        expect(verdict.valid, verdict.errors).to.be.true;
      });
    }

    for (const [label, block] of invalid) {
      it(`refuses ${label}`, () => {
        expect(portalAccepts(block), 'parser').to.be.false;
        expect(schemaVerdict({ portal: block }).valid, 'schema').to.be.false;
      });
    }

    it('offers the defaults the parser applies', () => {
      // The scaffolded block spells out every default, and reads back as the portal an empty
      // block makes.
      const applied = PortalConfig.scaffolded(suggested).toJSON() as unknown as Record<string, unknown>;
      const defaults: [string, unknown][] = [];
      const collect = (node: SchemaNode, path: string[]) => {
        for (const [key, property] of Object.entries(node.properties ?? {})) {
          if ('default' in property) {
            defaults.push([[...path, key].join('.'), property.default]);
          }
          collect(property, [...path, key]);
        }
      };
      collect(schema.definitions.portal, []);

      expect(defaults.map(([setting]) => setting)).to.include.members(['brand.colorMode', 'ai.pageActions']);
      for (const [setting, value] of defaults) {
        const actual = setting
          .split('.')
          .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], applied);
        expect(actual, setting).to.deep.equal(value);
      }
    });

    // The other way round is covered by the scaffold, which writes every setting that has a
    // default into a file the schema has to accept.
    it('names only settings the parser knows', () => {
      const settings: string[][] = [];
      const collect = (node: SchemaNode, path: string[]) => {
        for (const [key, property] of Object.entries(node.properties ?? {})) {
          settings.push([...path, key]);
          collect(property, [...path, key]);
        }
      };
      collect(schema.definitions.portal, []);

      expect(settings).to.have.length.greaterThan(10);
      for (const setting of settings) {
        const block = setting.reduceRight<unknown>((value, key) => ({ [key]: value }), { probe: true });
        const errors = PortalConfig.fromBlock(block, suggested).match(
          () => [],
          (found) => found
        );
        expect(errors, setting.join('.')).to.not.include(`'portal.${setting.join('.')}' is not a 'portal' setting.`);
      }
    });

    // Counting the specifications is the command's to do, so the name is optional here.
    it('leaves the name to the command when there are several specifications', () => {
      expect(schemaVerdict({ portal: {} }).valid).to.be.true;
      expect(PortalConfig.fromBlock({}, null).isErr()).to.be.true;
    });
  });

  describe('agrees with the portal on the languages block', () => {
    const valid: [string, object][] = [
      ['a language wanted but not yet published', { typescript: {} }],
      [
        'a published language',
        { python: { publishing: { package: { version: '1.0.0' }, packageConfiguration: { name: 'calc' } } } }
      ],
      // The record a source-only publish writes. apimatic/apimatic-io#2240.
      [
        'a repository with no release',
        { typescript: { publishing: { source: { repositoryUrl: 'https://github.com/acme/calc', branch: 'main' } } } }
      ],
      [
        'package settings without a release',
        { csharp: { publishing: { packageConfiguration: { packageId: 'Acme.Calc' } } } }
      ]
    ];

    const invalid: [string, unknown][] = [
      ['a block that is not an object', 'typescript'],
      ['a key that is no SDK language', { typescipt: {} }],
      ['an entry that is not an object', { csharp: 'yes' }],
      ['a publishing record that is not an object', { python: { publishing: 1 } }]
    ];

    // The name the SDK card installs is in `packageConfiguration`, so a release without one has no
    // package to name — the rejection the portal build reports. apimatic/apimatic-io#2240.
    it('asks for the package settings a release is named by', () => {
      const languages = { typescript: { publishing: { package: { version: '1.0.0' } } } };

      expect(schemaVerdict({ languages }).valid, 'schema').to.be.false;
    });

    // Each language names its package in its own fields, and the schema asks for the ones its
    // settings reader refuses to map without. Ruby and Go have no reader, so none.
    const identity: [string, object][] = [
      ['csharp', { packageId: 'Acme.Calc' }],
      ['typescript', { name: '@acme/calc' }],
      ['python', { name: 'acme-calc' }],
      ['java', { groupId: 'io.acme', artifactId: 'calc' }],
      ['php', { vendorName: 'acme', projectName: 'calc' }]
    ];

    for (const [language, packageConfiguration] of identity) {
      it(`asks ${language} to name its package`, () => {
        const release = { package: { version: '1.0.0' } };

        expect(schemaVerdict({ languages: { [language]: { publishing: { ...release, packageConfiguration } } } }).valid)
          .to.be.true;
        expect(
          schemaVerdict({ languages: { [language]: { publishing: { ...release, packageConfiguration: {} } } } }).valid
        ).to.be.false;
      });
    }

    // Codegen reads it from the Maven settings; no publish writes it, as the profile has no such field.
    it('accepts a copyright in the Java package settings, written by hand', () => {
      const java = { groupId: 'io.acme', artifactId: 'calc' };

      for (const copyright of ['Acme Inc.', null]) {
        const languages = { java: { publishing: { packageConfiguration: { ...java, copyright } } } };

        const verdict = schemaVerdict({ languages });
        expect(verdict.valid, verdict.errors).to.be.true;
      }
    });

    // Codegen reads it from the Composer settings; no publish writes it, as the profile has no such field.
    it('accepts a namespace in the PHP package settings, written by hand', () => {
      const php = { vendorName: 'acme', projectName: 'calc', namespace: 'Acme\\Calc' };

      const verdict = schemaVerdict({ languages: { php: { publishing: { packageConfiguration: php } } } });
      expect(verdict.valid, verdict.errors).to.be.true;
    });

    // The editor asks for what the portal build requires, as it does for the plugin's identity;
    // the parser stays lenient, so a file another APIMatic tool wrote is still read.
    const unknownKey: [string, object][] = [
      ['an entry', { csharp: { notes: 'x' } }],
      ['a publishing record', { csharp: { publishing: { future: 1 } } }],
      [
        'a source',
        { csharp: { publishing: { source: { repositoryUrl: 'https://github.com/acme/calc', tag: 'v1' } } } }
      ],
      ['a release', { csharp: { publishing: { package: { version: '1.0.0', name: 'Acme.Calc' } } } }],
      [
        'package settings',
        { csharp: { publishing: { packageConfiguration: { packageId: 'Acme.Calc', licence: 'MIT' } } } }
      ]
    ];

    for (const [label, languages] of unknownKey) {
      it(`refuses a key this CLI does not write in ${label}, which the file is still read with`, () => {
        expect(languagesAccepted(languages), 'portal').to.be.true;
        expect(schemaVerdict({ languages }).valid, 'schema').to.be.false;
      });
    }

    for (const [label, languages] of valid) {
      it(`accepts ${label}`, () => {
        expect(languagesAccepted(languages), 'portal').to.be.true;
        const verdict = schemaVerdict({ languages });
        expect(verdict.valid, verdict.errors).to.be.true;
      });
    }

    for (const [label, languages] of invalid) {
      it(`refuses ${label}`, () => {
        expect(languagesAccepted(languages), 'portal').to.be.false;
        expect(schemaVerdict({ languages }).valid, 'schema').to.be.false;
      });
    }

    // A file `sdk publish` alone wrote is valid; refusing an empty block is the portal command's rule.
    it('leaves refusing an empty block to the portal command, which builds without SDKs from none', () => {
      expect(schemaVerdict({ languages: {} }).valid).to.be.true;
      expect(languagesAccepted({})).to.be.false;
      expect(schemaVerdict({}).valid).to.be.true;
      expect(languagesAccepted(undefined)).to.be.true;
    });

    // Nothing generates these yet, so nothing writes them: `sdk generate` refuses a language
    // outside `CODEGEN_OPTIONS`, and a publish records only what it generated.
    for (const language of ['ruby', 'go']) {
      it(`refuses ${language}, which nothing can generate yet`, () => {
        const languages = { [language]: {} };

        expect(schemaVerdict({ languages }).valid, 'schema').to.be.false;
        expect(languagesAccepted(languages), 'portal').to.be.false;
      });
    }

    // The portal reads the record leniently, as not recorded where it has the wrong shape; the
    // schema types it for the editor.
    it('types the publishing record, which the portal reads leniently', () => {
      const languages = { csharp: { publishing: { source: 'github.com/acme/calc' } } };

      expect(languagesAccepted(languages)).to.be.true;
      expect(schemaVerdict({ languages }).valid).to.be.false;
    });
  });

  // What #2253 was: the schema described a shape `sdk publish` never writes, and never described
  // the one it does. Every field is given, so a field the CLI writes and the schema leaves out
  // fails here rather than in a user's editor.
  describe('accepts what `sdk publish` writes', () => {
    const person = { name: 'Acme', email: 'dev@acme.io', url: null };

    const publishable = [Language.CSHARP, Language.TYPESCRIPT, Language.PYTHON, Language.JAVA, Language.PHP] as const;

    it('covers every language the CLI can generate', () => {
      expect([...publishable]).to.have.members([...AVAILABLE_LANGUAGES]);
    });

    const configurations: { [L in (typeof publishable)[number]]: PackageConfigurationForLanguage[L] } = {
      [Language.CSHARP]: {
        packageId: 'Acme.Calc',
        authors: 'Acme',
        description: null,
        title: null,
        packageTags: null,
        repositoryUrl: null,
        repositoryType: null,
        packageProjectUrl: null,
        packageIcon: null,
        packageReleaseNotes: null,
        copyright: null
      },
      [Language.PYTHON]: {
        name: 'acme-calc',
        description: null,
        authors: [{ email: null, name: 'Acme' }],
        maintainers: [],
        keywords: ['sdk'],
        classifiers: [],
        urls: { Homepage: 'https://acme.io' }
      },
      [Language.TYPESCRIPT]: {
        name: '@acme/calc',
        author: person,
        description: null,
        contributors: [person],
        bugs: { url: null, email: null },
        keywords: ['sdk'],
        homepage: null,
        repository: { type: null, url: null, directory: null }
      },
      [Language.JAVA]: {
        groupId: 'io.acme',
        artifactId: 'calc',
        name: 'Acme Calc',
        description: 'Calc SDK',
        url: 'https://acme.io',
        developers: [{ name: 'Acme', email: 'dev@acme.io', organization: null, organizationUrl: null }],
        distributionManagement: { snapShotRepository: { id: 'ossrh', name: null, url: null } },
        scm: { connection: 'scm:git:...', developerConnection: 'scm:git:...', url: 'https://github.com/acme/calc' }
      },
      [Language.PHP]: {
        vendorName: 'acme',
        projectName: 'calc',
        description: 'Calc SDK',
        type: null,
        keywords: ['sdk'],
        homepage: null,
        authors: [{ name: 'Acme', email: 'dev@acme.io', homepage: null, role: null }],
        support: {
          email: null,
          issues: 'https://github.com/acme/calc/issues',
          forum: null,
          wiki: null,
          irc: null,
          chat: null,
          source: null,
          docs: null,
          rss: null
        }
      }
    };

    const gitConfiguration = { isEnabled: true, credentialsId: 'creds', repositoryName: 'acme/calc', branch: 'main' };
    const version = SemVersion.tryCreate('1.0.0')._unsafeUnwrap();

    for (const language of publishable) {
      it(`the record a ${language} publish records`, () => {
        const entry = buildLanguageEntry(language, gitConfiguration, configurations[language], version);
        const file = JSON.parse(JSON.stringify({ languages: { [language]: entry } }));

        const verdict = schemaVerdict(file);
        expect(verdict.valid, verdict.errors).to.be.true;
      });

      it(`the record a ${language} source-only publish records`, () => {
        const entry = buildLanguageEntry(language, gitConfiguration, undefined, undefined);
        const file = JSON.parse(JSON.stringify({ languages: { [language]: entry } }));

        const verdict = schemaVerdict(file);
        expect(verdict.valid, verdict.errors).to.be.true;
      });
    }
  });

  describe('is lenient where the file is', () => {
    /** What the document's own checks find, the portal's parser aside. */
    const documentAccepts = (file: object): boolean =>
      ApimaticConfigDocument.parse(JSON.stringify(file))._unsafeUnwrap().findingsFor('root', 'plugin', 'languages')
        .length === 0;

    const identity = { pluginId: 'acme-payments', pluginName: 'Acme Payments', pluginVersion: '0.1.0' };

    const cases: [string, object, boolean][] = [
      [
        'unknown root keys and unknown plugin fields',
        {
          $schema: APIMATIC_SCHEMA_URL,
          schemaVersion: 1,
          future: { anything: true },
          portal: {},
          plugin: { ...identity, notes: 'kept' },
          languages: { typescript: {} }
        },
        true
      ],
      ['a file whose only language entry is empty', { languages: { typescript: {} } }, true],
      ['a file with nothing in it', {}, true],
      ['another schema version', { schemaVersion: 2 }, false],
      ['a plugin ID with spaces', { plugin: { ...identity, pluginId: 'Acme Payments' } }, false],
      ['a plugin version that is not major.minor.patch', { plugin: { ...identity, pluginVersion: '1.0' } }, false]
    ];

    for (const [label, file, accepted] of cases) {
      it(`${accepted ? 'accepts' : 'refuses'} ${label}`, () => {
        expect(documentAccepts(file), 'document').to.equal(accepted);
        const verdict = schemaVerdict(file);
        expect(verdict.valid, verdict.errors || 'schema').to.equal(accepted);
      });
    }

    // The service generates no plugin without its ID, name and version, so the editor asks for
    // them. The file is still read without them: `plugin generate` asks for a missing ID or name.
    const incomplete: [string, object][] = [
      ['an empty plugin block', {}],
      ['a plugin without an ID', { pluginName: identity.pluginName, pluginVersion: identity.pluginVersion }],
      ['a plugin without a name', { pluginId: identity.pluginId, pluginVersion: identity.pluginVersion }],
      ['a plugin with a blank name', { ...identity, pluginName: ' ' }],
      ['a plugin without a version', { pluginId: identity.pluginId, pluginName: identity.pluginName }]
    ];

    for (const [label, plugin] of incomplete) {
      it(`asks for the identity in ${label}, which the file is still read without`, () => {
        expect(documentAccepts({ plugin }), 'document').to.be.true;
        expect(schemaVerdict({ plugin }).valid, 'schema').to.be.false;
      });
    }
  });
});
