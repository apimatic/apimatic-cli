import { expect } from 'chai';
import { DirectoryPath } from '../../../src/types/file/directoryPath';
import { PortalConfig } from '../../../src/types/portal/portal-config';
import { SuggestedSite } from '../../../src/types/portal/config/site-config';

describe('PortalConfig', () => {
  const suggested: SuggestedSite = { name: 'Spec Title', description: 'What the spec says.' };
  const source = new DirectoryPath('src');

  // Through JSON so the block is what a file would hand over: `undefined` fields dropped.
  const parse = (value: unknown, site: SuggestedSite | null = suggested) =>
    PortalConfig.fromBlock(JSON.parse(JSON.stringify(value)), site);
  const config = (value: unknown, site: SuggestedSite | null = suggested) => parse(value, site)._unsafeUnwrap();
  const errorsOf = (value: unknown, site: SuggestedSite | null = suggested) => parse(value, site)._unsafeUnwrapErr();

  describe('the block itself', () => {
    it('is required', () => {
      expect(PortalConfig.fromBlock(undefined, suggested)._unsafeUnwrapErr()).to.deep.equal(["'portal' is required."]);
    });

    it('must be a JSON object, and says so rather than calling a present block missing', () => {
      for (const block of ['Calc', [], null, 7]) {
        expect(PortalConfig.fromBlock(block, suggested)._unsafeUnwrapErr(), JSON.stringify(block)).to.deep.equal([
          "'portal' must be a JSON object."
        ]);
      }
    });

    it('builds a portal from an empty block, with every default', () => {
      const portal = config({});
      const identity = portal.identity();

      expect(portal.siteTitle()).to.equal('Spec Title');
      expect(identity.description).to.equal('What the spec says.');
      expect(identity.siteUrl).to.be.null;
      expect(portal.brandSettings().logoImages()).to.be.null;
      expect(portal.brandSettings().faviconImage()).to.be.null;
      expect(portal.brandSettings().brandColors().primaryColors()).to.be.null;
      expect(portal.brandSettings().mode()).to.equal('both');
      expect(identity.links).to.be.empty;
      expect(identity.pageActions).to.be.true;
      expect(portal.staticFiles()).to.be.empty;
    });

    it('refuses a namespace that is not an object', () => {
      expect(errorsOf({ site: 'Calc', brand: [] })).to.deep.equal([
        "'portal.site' must be a JSON object.",
        "'portal.brand' must be a JSON object."
      ]);
    });
  });

  describe('unknown settings', () => {
    it('names each by its dotted path, at every level', () => {
      expect(
        errorsOf({
          theme: {},
          site: { title: 'x' },
          brand: { colors: { accent: '#fff' } },
          ai: { hideActions: true }
        })
      ).to.deep.equal([
        "'portal.theme' is not a 'portal' setting.",
        "'portal.site.title' is not a 'portal' setting.",
        "'portal.brand.colors.accent' is not a 'portal' setting.",
        "'portal.ai.hideActions' is not a 'portal' setting."
      ]);
    });

    // The flat block never shipped, so its keys get no migration hint.
    it('reports the flat keys of the earlier block as unknown, with no hint', () => {
      expect(errorsOf({ title: 'Calc', siteUrl: 'https://docs.test', aiPageActions: false })).to.deep.equal([
        "'portal.title' is not a 'portal' setting.",
        "'portal.siteUrl' is not a 'portal' setting.",
        "'portal.aiPageActions' is not a 'portal' setting."
      ]);
    });

    // `JSON.parse` will happily hand back a document keyed by a prototype member.
    it('reports a key named after a prototype member like any other', () => {
      const errors = PortalConfig.fromBlock(JSON.parse('{"toString":"x","site":{"constructor":1}}'), suggested);

      expect(errors._unsafeUnwrapErr()).to.deep.equal([
        "'portal.toString' is not a 'portal' setting.",
        "'portal.site.constructor' is not a 'portal' setting."
      ]);
    });

    it('reports them alongside every invalid setting, so one edit fixes the file', () => {
      const errors = errorsOf({
        theme: {},
        site: { name: '', url: 'https://x.test/?a=1' },
        brand: { colorMode: 'sepia' },
        ai: { pageActions: 'no' }
      });

      expect(errors).to.have.lengthOf(5);
      expect(errors[0]).to.equal("'portal.theme' is not a 'portal' setting.");
    });
  });

  describe('site', () => {
    it('takes the name the block gives over the specification’s, trimmed', () => {
      expect(config({ site: { name: '  Calc  ' } }).siteTitle()).to.equal('Calc');
    });

    it('refuses a blank name rather than falling back to the specification’s', () => {
      for (const name of ['', '   ', 7]) {
        expect(errorsOf({ site: { name } }), JSON.stringify(name)).to.deep.equal([
          "'portal.site.name' must be a non-empty string."
        ]);
      }
    });

    it('requires a name when there are several specifications, since none of them speaks for the portal', () => {
      expect(errorsOf({}, null)).to.deep.equal([
        "'portal.site.name' is required when 'spec' holds more than one specification."
      ]);
      expect(config({ site: { name: 'Calc' } }, null).siteTitle()).to.equal('Calc');
    });

    it('has no description with several specifications unless the block gives one', () => {
      expect(config({ site: { name: 'Calc' } }, null).identity().description).to.be.null;
    });

    it('trims the description', () => {
      expect(config({ site: { description: '  Docs  ' } }).identity().description).to.equal('Docs');
    });

    // Blank is how the block turns the specification's description off.
    it('treats a blank description as none, not as absent', () => {
      for (const description of ['', '   ', '\n\t']) {
        expect(config({ site: { description } }).identity().description, JSON.stringify(description)).to.be.null;
      }
    });

    it('refuses a description that is not a string', () => {
      expect(errorsOf({ site: { description: 5 } })).to.deep.equal(["'portal.site.description' must be a string."]);
    });

    it('keeps the path of the address, dropping a trailing slash and keeping a port', () => {
      expect(config({ site: { url: 'https://docs.example.com/' } }).identity().siteUrl).to.equal(
        'https://docs.example.com'
      );
      expect(config({ site: { url: 'https://docs.example.com:8443' } }).identity().siteUrl).to.equal(
        'https://docs.example.com:8443'
      );
      expect(config({ site: { url: 'HTTPS://Example.com/Docs/v2/' } }).identity().siteUrl).to.equal(
        'https://example.com/Docs/v2'
      );
    });

    it('hands over the address it parsed, or none without one', () => {
      const address = config({ site: { url: 'https://acme.github.io/docs/' } }).siteAddress();

      expect(address?.path()).to.equal('/docs/');
      expect(config({}).siteAddress()).to.be.null;
    });

    it('refuses an address carrying a query or fragment, or one that is not http', () => {
      for (const url of ['https://x.test/?a=1', 'https://x.test/#top', 'ftp://x.test', 'x.test', 'https:x.test', '']) {
        expect(errorsOf({ site: { url } }), url).to.have.lengthOf(1);
      }
    });
  });

  describe('brand', () => {
    const notAnAddress = (path: string) =>
      `'${path}' must be an address starting with 'https://' and a host, with no spaces, for example ` +
      "'https://cdn.example.com/logo.png'.";
    const neitherAddressNorFile = (path: string) =>
      `'${path}' must be an address starting with 'https://', or a path relative to 'src' inside the 'static' ` +
      "directory, for example 'https://cdn.example.com/logo.png' or 'static/images/logo.png'.";
    const holdsCredentials = (path: string) =>
      `'${path}' must not hold a user name or password, which every page would show to its readers: use a public ` +
      "address, for example 'https://cdn.example.com/logo.png'.";

    describe('logo', () => {
      it('uses one path for both modes', () => {
        const logo = config({ brand: { logo: 'static/images/logo.png' } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('/images/logo.png');
        expect(logo?.dark().address()).to.equal('/images/logo.png');
      });

      it('takes a path per mode', () => {
        const logo = config({ brand: { logo: { light: 'static/light.svg', dark: 'static/dark.svg' } } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('/light.svg');
        expect(logo?.dark().address()).to.equal('/dark.svg');
      });

      it('needs both modes once it names either', () => {
        expect(errorsOf({ brand: { logo: { light: 'static/light.svg' } } })).to.deep.equal([
          "'portal.brand.logo.dark' is required."
        ]);
        expect(errorsOf({ brand: { logo: { light: 'static/light.svg', dark: '' } } })).to.deep.equal([
          "'portal.brand.logo.dark' must be a non-empty string."
        ]);
      });

      it('refuses anything but a path or a pair', () => {
        expect(errorsOf({ brand: { logo: 7 } })).to.deep.equal([
          "'portal.brand.logo' must be a string, or an object with 'light' and 'dark'."
        ]);
        expect(errorsOf({ brand: { logo: { light: 'static/a.svg', dark: 'static/b.svg', auto: 'x' } } })).to.deep.equal(
          ["'portal.brand.logo.auto' is not a 'portal' setting."]
        );
      });

      it('accepts backslashes and a leading ./ from hand-written paths', () => {
        const logo = config({ brand: { logo: './static\\images\\logo.png' } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('/images/logo.png');
        expect(logo?.light().staticFile()?.resolveIn(source).relativeTo(source)).to.equal('static/images/logo.png');
      });

      it('refuses a path outside static/, one escaping it, and one that names no file', () => {
        for (const logo of ['images/logo.png', 'static/', 'static/../secret.png', 'static/images/', '']) {
          expect(errorsOf({ brand: { logo } }), logo).to.have.lengthOf(1);
        }
      });

      // `static//logo.png` finds the file on disk, and would be served as `//logo.png`: an
      // address the browser fetches from a host called `logo.png`.
      it('refuses a path with a name missing, or one standing for the directory it is in', () => {
        for (const logo of ['static//logo.png', 'static\\\\logo.png', 'static/./logo.png', 'static/ /logo.png']) {
          expect(errorsOf({ brand: { logo } }), logo).to.have.lengthOf(1);
        }
      });

      it('escapes each name in the address it is served at', () => {
        const logo = config({ brand: { logo: 'static/my logo #1?.png' } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('/my%20logo%20%231%3F.png');
        expect(logo?.light().staticFile()?.resolveIn(source).relativeTo(source)).to.equal('static/my logo #1?.png');
      });

      it('uses one https address for both modes, and names no file for it', () => {
        const logo = config({ brand: { logo: 'https://cdn.example.com/brand/logo.svg' } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('https://cdn.example.com/brand/logo.svg');
        expect(logo?.dark().address()).to.equal('https://cdn.example.com/brand/logo.svg');
        expect(logo?.light().staticFile()).to.be.null;
      });

      it('takes a file for one mode and an address for the other', () => {
        const logo = config({
          brand: { logo: { light: 'static/logo-light.svg', dark: 'https://cdn.example.com/logo-dark.svg' } }
        })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('/logo-light.svg');
        expect(logo?.dark().address()).to.equal('https://cdn.example.com/logo-dark.svg');
      });

      it('keeps an address as it parses: the scheme and host in lowercase, and a query whole', () => {
        const logo = config({ brand: { logo: 'HTTPS://CDN.Example.com/logo.svg?v=2' } })
          .brandSettings()
          .logoImages();

        expect(logo?.light().address()).to.equal('https://cdn.example.com/logo.svg?v=2');
      });

      // A portal served over https upgrades or blocks an image that is not, so http is told to be https.
      it('refuses an address that is not https, that names no host, or that holds a space', () => {
        for (const logo of [
          'http://cdn.example.com/logo.png',
          'HTTP://cdn.example.com/logo.png',
          'https://',
          'https:///logo.png',
          'https:cdn.example.com/logo.png',
          'https://cdn.example.com/my logo.png',
          ' https://cdn.example.com/logo.png'
        ]) {
          expect(errorsOf({ brand: { logo } }), JSON.stringify(logo)).to.deep.equal([
            notAnAddress('portal.brand.logo')
          ]);
        }
      });

      // The message names both, since a path that is no file here is often an address without its https://.
      it('refuses what is neither an https address nor a file in the static directory', () => {
        for (const logo of ['//cdn.example.com/logo.png', 'cdn.example.com/logo.png', 'images/logo.png', '/logo.png']) {
          expect(errorsOf({ brand: { logo } }), logo).to.deep.equal([neitherAddressNorFile('portal.brand.logo')]);
        }
      });

      // The address is written into every page, so a password in it would be published to every reader.
      it('refuses an address with a user name or password, however little of one it holds', () => {
        for (const logo of [
          'https://user:s3cret@cdn.example.com/logo.png',
          'https://token@cdn.example.com/logo.png',
          'https://:s3cret@cdn.example.com/logo.png',
          'https://@cdn.example.com/logo.png',
          'HTTPS://User:Pass@CDN.Example.com:8443/logo.png',
          'https://a@b@cdn.example.com/logo.png'
        ]) {
          expect(errorsOf({ brand: { logo } }), logo).to.deep.equal([holdsCredentials('portal.brand.logo')]);
        }
      });

      it('takes an @ after the host, in the path, the query or the fragment', () => {
        for (const logo of [
          'https://cdn.jsdelivr.net/npm/brand@1.2.0/logo.svg',
          'https://cdn.example.com/logo.png?by=a@b',
          'https://cdn.example.com/logo.png#a@b'
        ]) {
          expect(parse({ brand: { logo } }).isOk(), logo).to.be.true;
        }
      });

      it('names the mode whose image it refuses', () => {
        expect(
          errorsOf({ brand: { logo: { light: 'cdn.example.com/logo.png', dark: 'http://cdn.example.com/logo.png' } } })
        ).to.deep.equal([neitherAddressNorFile('portal.brand.logo.light'), notAnAddress('portal.brand.logo.dark')]);
      });
    });

    describe('favicon', () => {
      it('defaults to the light logo', () => {
        const brand = config({
          brand: { logo: { light: 'static/light.svg', dark: 'static/dark.svg' } }
        }).brandSettings();

        expect(brand.faviconImage()?.address()).to.equal('/light.svg');
      });

      it('is the file the block names when it names one', () => {
        const brand = config({ brand: { logo: 'static/logo.svg', favicon: 'static/favicon.ico' } }).brandSettings();

        expect(brand.faviconImage()?.address()).to.equal('/favicon.ico');
      });

      it('defaults to a light logo at an address', () => {
        const brand = config({
          brand: { logo: { light: 'https://cdn.example.com/light.svg', dark: 'static/dark.svg' } }
        }).brandSettings();

        expect(brand.faviconImage()?.address()).to.equal('https://cdn.example.com/light.svg');
      });

      it('is the address the block names when it names one', () => {
        const brand = config({
          brand: { logo: 'static/logo.svg', favicon: 'https://cdn.example.com/favicon.ico?v=3' }
        }).brandSettings();

        expect(brand.faviconImage()?.address()).to.equal('https://cdn.example.com/favicon.ico?v=3');
      });

      it('refuses a path outside static/, and an address that is not https', () => {
        expect(errorsOf({ brand: { favicon: 'favicon.ico' } })).to.deep.equal([
          neitherAddressNorFile('portal.brand.favicon')
        ]);
        expect(errorsOf({ brand: { favicon: 'http://cdn.example.com/favicon.ico' } })).to.deep.equal([
          notAnAddress('portal.brand.favicon')
        ]);
        expect(errorsOf({ brand: { favicon: 'https://user:s3cret@cdn.example.com/favicon.ico' } })).to.deep.equal([
          holdsCredentials('portal.brand.favicon')
        ]);
      });
    });

    for (const part of ['header', 'footer'] as const) {
      describe(part, () => {
        const partFile = (value: unknown) => {
          const brand = config({ brand: { [part]: value } }).brandSettings();
          return part === 'header' ? brand.headerFile() : brand.footerFile();
        };

        it('names no file unless the block does', () => {
          expect(partFile(undefined)).to.be.null;
        });

        it('takes a path inside src, with the backslashes, leading ./ and spaces of a hand-written one', () => {
          const written = [`components/${part}.html`, `.\\components\\${part}.html`, ` ./components/${part}.html `];

          for (const value of written) {
            expect(partFile(value)?.resolveIn(source).relativeTo(source), value).to.equal(`components/${part}.html`);
            expect(partFile(value)?.settingPath(), value).to.equal(`portal.brand.${part}`);
          }
        });

        it('takes a file at the top of src, an extension in any case, and a folder that only starts like a taken one', () => {
          for (const value of ['part.html', 'components/Part.HTML', 'statics/part.html']) {
            expect(partFile(value)?.resolveIn(source).relativeTo(source)).to.equal(value);
          }
        });

        const refusal = (value: unknown) => errorsOf({ brand: { [part]: value } });

        it('says what the setting holds for anything but text, and that a blank one is empty', () => {
          for (const value of [7, null, {}, [], true]) {
            expect(refusal(value), JSON.stringify(value)).to.deep.equal([
              `'portal.brand.${part}' must be the path of an HTML file.`
            ]);
          }
          for (const value of ['', '   ']) {
            expect(refusal(value), JSON.stringify(value)).to.deep.equal([`'portal.brand.${part}' is empty.`]);
          }
        });

        it('says the setting holds a path, for a value that is HTML or a web address', () => {
          for (const value of ['<div>Acme</div>', 'https://acme.com/partials/part.html', '//acme.com/part.html']) {
            expect(refusal(value), value).to.deep.equal([
              `'portal.brand.${part}' must be a file path, not HTML or a URL.`
            ]);
          }
        });

        it('says the path does not start with a slash', () => {
          for (const value of ['/components/part.html', '\\components\\part.html']) {
            expect(refusal(value), value).to.deep.equal([`'portal.brand.${part}' must not start with '/'.`]);
          }
        });

        it('says the path must be inside src, for one with a drive or that climbs out anywhere along it', () => {
          const outside = [
            'C:\\site\\part.html',
            'C:part.html',
            '../part.html',
            './../part.html',
            'components/../../part.html',
            'components\\..\\..\\part.html',
            'a/b/../../../part.html'
          ];
          for (const value of outside) {
            expect(refusal(value), value).to.deep.equal([`'portal.brand.${part}' must be inside 'src'.`]);
          }
        });

        // Written from the project rather than from src, it names `src/src/…`; in any case, as Windows and macOS read it.
        it('says the path does not start with src/', () => {
          for (const value of ['src/components/part.html', './Src\\part.html', 'SRC/part.html']) {
            expect(refusal(value), value).to.deep.equal([`'portal.brand.${part}' must not start with 'src/'.`]);
          }
        });

        // `static/` is published as it is, and `spec/` and `content/` are read as specifications and pages.
        it('names the folder the build reads in its own way, in any case, and says to move the file', () => {
          const refused = [
            ['static/part.html', 'static'],
            ['Static/part.html', 'static'],
            ['./static/part.html', 'static'],
            ['SPEC\\x.html', 'spec'],
            ['spec/x.html', 'spec'],
            ['content/x.html', 'content']
          ];

          for (const [value, folder] of refused) {
            expect(refusal(value), value).to.deep.equal([
              `'portal.brand.${part}' can't be in '${folder}'. Move the file to 'components'.`
            ]);
          }
        });

        it('says the file ends in .html, for one that does not', () => {
          for (const value of ['part.htm', 'components/part.md', 'components']) {
            expect(refusal(value), value).to.deep.equal([`'portal.brand.${part}' must end in '.html'.`]);
          }
        });

        it('says what the setting holds for any other: a folder, a blank name, a dot or two in the middle', () => {
          const refused = [
            'components/',
            'components//part.html',
            'components/ /part.html',
            'components/./part.html',
            'components/../static/part.html'
          ];

          for (const value of refused) {
            expect(refusal(value), value).to.deep.equal([`'portal.brand.${part}' must be the path of an HTML file.`]);
          }
        });
      });
    }

    describe('the header and the footer', () => {
      const named = (brand: object) =>
        config({ brand })
          .brandSettings()
          .htmlFiles()
          .map(({ file, settings }) => [file.resolveIn(source).relativeTo(source), settings]);

      it('are listed header first, each with the setting that names it, and are none when the block names none', () => {
        expect(
          named({ logo: 'static/logo.svg', header: 'components/header.html', footer: 'components/footer.html' })
        ).to.deep.equal([
          ['components/header.html', ['portal.brand.header']],
          ['components/footer.html', ['portal.brand.footer']]
        ]);
        expect(named({ footer: 'components/footer.html' })).to.deep.equal([
          ['components/footer.html', ['portal.brand.footer']]
        ]);
        expect(named({ logo: 'static/logo.svg' })).to.be.empty;
      });

      // It is then read, judged and reported once, as one image named for both colour modes is.
      it('may be one file, which is then listed once, with both settings', () => {
        const brand = { header: 'components/part.html', footer: './components\\part.html' };

        expect(named(brand)).to.deep.equal([['components/part.html', ['portal.brand.header', 'portal.brand.footer']]]);
      });
    });

    it('lists every file it names once', () => {
      const files = (brand: object) =>
        config({ brand })
          .staticFiles()
          .map((file) => file.resolveIn(source).relativeTo(source));

      expect(files({ logo: 'static/logo.svg' })).to.deep.equal(['static/logo.svg']);
      expect(
        files({ logo: { light: 'static/light.svg', dark: 'static/dark.svg' }, favicon: 'static/favicon.ico' })
      ).to.deep.equal(['static/light.svg', 'static/dark.svg', 'static/favicon.ico']);
      expect(
        files({ logo: { light: 'static/logo.svg', dark: 'static/logo.svg' }, favicon: './static/logo.svg' })
      ).to.deep.equal(['static/logo.svg']);
    });

    // The build neither looks for an address on disk nor copies it.
    it('lists no file for an image at an address', () => {
      const files = (brand: object) =>
        config({ brand })
          .staticFiles()
          .map((file) => file.resolveIn(source).relativeTo(source));
      const address = 'https://cdn.example.com/logo.svg';

      expect(files({ logo: address })).to.be.empty;
      expect(files({ logo: { light: address, dark: address }, favicon: address })).to.be.empty;
      expect(
        files({ logo: { light: 'static/light.svg', dark: address }, favicon: 'https://cdn.example.com/favicon.ico' })
      ).to.deep.equal(['static/light.svg']);
      expect(files({ logo: address, favicon: 'static/favicon.ico' })).to.deep.equal(['static/favicon.ico']);
    });

    describe('colors', () => {
      it('uses one primary for both modes, or one per mode', () => {
        const single = config({ brand: { colors: { primary: '#1d4ed8' } } })
          .brandSettings()
          .brandColors();
        const pair = config({ brand: { colors: { primary: { light: '#1d4ed8', dark: '#93c5fd' } } } })
          .brandSettings()
          .brandColors();

        expect(single.primaryColors()?.light.toString()).to.equal('#1d4ed8');
        expect(single.primaryColors()?.dark.toString()).to.equal('#1d4ed8');
        expect(pair.primaryColors()?.dark.toString()).to.equal('#93c5fd');
      });

      it('refuses a primary that is not hex', () => {
        expect(errorsOf({ brand: { colors: { primary: 'blue' } } })).to.deep.equal([
          "'portal.brand.colors.primary' must be a colour written as #rgb or #rrggbb, for example '#1d4ed8'."
        ]);
        expect(
          errorsOf({ brand: { colors: { primary: { light: '#fff', dark: 'hsl(210, 90%, 80%)' } } } })
        ).to.have.lengthOf(1);
      });
    });

    it('accepts the listed colour modes, and refuses others', () => {
      expect(
        config({ brand: { colorMode: 'dark' } })
          .brandSettings()
          .mode()
      ).to.equal('dark');
      expect(errorsOf({ brand: { colorMode: 'auto' } })).to.deep.equal([
        "'portal.brand.colorMode' must be one of 'light', 'dark' or 'both'."
      ]);
    });

    describe('whiteLabel', () => {
      it('leaves the portal branded unless the block white-labels it, and tells the browser', () => {
        expect(config({}).identity().whiteLabel).to.be.false;
        expect(config({ brand: { whiteLabel: false } }).identity().whiteLabel).to.be.false;
        expect(config({ brand: { whiteLabel: true } }).identity().whiteLabel).to.be.true;
      });

      it('refuses anything but true or false', () => {
        for (const whiteLabel of ['true', 1, null, {}]) {
          expect(errorsOf({ brand: { whiteLabel } }), JSON.stringify(whiteLabel)).to.deep.equal([
            "'portal.brand.whiteLabel' must be true or false."
          ]);
        }
      });

      // Quickstart writes `toJSON()`, and white labelling is not advertised.
      it('is left out of the block, set or not', () => {
        for (const brand of [{}, { whiteLabel: false }, { whiteLabel: true }]) {
          expect(config({ brand }).toJSON().brand, JSON.stringify(brand)).to.not.have.property('whiteLabel');
        }
      });
    });
  });

  describe('navigation', () => {
    it('marks a link to another site external and a page of the portal not', () => {
      const { links } = config({
        navigation: {
          links: [
            { label: 'Status', url: 'https://status.example.com' },
            { label: 'Auth', url: '/authentication' }
          ]
        }
      }).identity();

      expect(links).to.deep.equal([
        { label: 'Status', url: 'https://status.example.com', external: true },
        { label: 'Auth', url: '/authentication', external: false }
      ]);
    });

    it('refuses an address that is neither a page of the portal nor a web address', () => {
      for (const url of ['mailto:docs@example.com', 'docs/x', 'javascript:alert(1)', '//example.com', '']) {
        expect(errorsOf({ navigation: { links: [{ label: 'x', url }] } }), url).to.deep.equal([
          "'portal.navigation.links[0].url' must be a page of the portal starting with '/', or an address starting with 'https://' or 'http://'."
        ]);
      }
    });

    // Each starts with '/' or 'https:', and a browser still takes it to another site, or on an
    // https portal to a path of its own.
    it('refuses an address a browser reads differently from how it is written', () => {
      for (const url of [
        '/\\example.com',
        '/\t/example.com',
        '/\n/example.com',
        'https:example.com',
        'https:/example.com'
      ]) {
        expect(errorsOf({ navigation: { links: [{ label: 'x', url }] } }), JSON.stringify(url)).to.have.lengthOf(1);
      }
    });

    // Past its dot segments each resolves to `//example.com`, which the header writes out as another site.
    it('refuses a page with an empty segment in its path', () => {
      for (const url of [
        '/docs//page',
        '/.//example.com',
        '/..//example.com',
        '/%2e//example.com',
        '/docs/..//example.com',
        '/././/example.com',
        '/.\t//example.com'
      ]) {
        expect(errorsOf({ navigation: { links: [{ label: 'x', url }] } }), JSON.stringify(url)).to.have.lengthOf(1);
      }
    });

    it('writes a page of the portal as the browser resolves it', () => {
      const [link] = config({
        navigation: { links: [{ label: 'x', url: '/guides/../start here?tab=1#top' }] }
      }).identity().links;

      expect(link.url).to.equal('/start%20here?tab=1#top');
    });

    it('names each broken link by its position', () => {
      expect(
        errorsOf({ navigation: { links: [{ label: 'ok', url: '/' }, 'Status', { label: ' ', url: '/', icon: 'x' }] } })
      ).to.deep.equal([
        "'portal.navigation.links[1]' must be a JSON object with 'label' and 'url'.",
        "'portal.navigation.links[2].icon' is not a 'portal' setting.",
        "'portal.navigation.links[2].label' must be a non-empty string."
      ]);
      expect(errorsOf({ navigation: { links: {} } })).to.deep.equal([
        "'portal.navigation.links' must be a list of links."
      ]);
    });

    describe('showLogoAndName', () => {
      it('shows the logo and the name in the bar unless the block turns them off, and tells the browser', () => {
        expect(config({}).identity().showLogoAndName).to.be.true;
        expect(config({ navigation: { showLogoAndName: true } }).identity().showLogoAndName).to.be.true;
        expect(config({ navigation: { showLogoAndName: false } }).identity().showLogoAndName).to.be.false;
      });

      it('refuses anything but true or false', () => {
        for (const showLogoAndName of ['false', 0, null, {}]) {
          expect(errorsOf({ navigation: { showLogoAndName } }), JSON.stringify(showLogoAndName)).to.deep.equal([
            "'portal.navigation.showLogoAndName' must be true or false."
          ]);
        }
      });

      // Quickstart writes `toJSON()`, which spells out every default, this one as well.
      it('is written in the block, as set or as its default', () => {
        expect(config({ navigation: { showLogoAndName: false } }).toJSON().navigation).to.deep.equal({
          links: [],
          showLogoAndName: false
        });
        expect(config({}).toJSON().navigation).to.deep.equal({ links: [], showLogoAndName: true });
      });
    });
  });

  describe('ai', () => {
    // Each page offers to open itself in ChatGPT, Claude, Cursor or Scira. A portal
    // published under someone else's brand carries that endorsement, so it can be refused.
    it('offers the page actions unless the block turns them off', () => {
      expect(config({ ai: { pageActions: false } }).identity().pageActions).to.be.false;
      expect(errorsOf({ ai: { pageActions: 'no' } })).to.deep.equal(["'portal.ai.pageActions' must be true or false."]);
    });
  });

  describe('insights', () => {
    const gtm = 'portal.insights.analytics.googleTagManager';
    const ga = 'portal.insights.analytics.googleAnalytics';
    const keep = 'portal.insights.analytics.keepQueryParams';

    it('refuses an insights block that is not an object, and a key beside analytics and feedback', () => {
      expect(errorsOf({ insights: 'GTM-ABC123' })).to.deep.equal(["'portal.insights' must be a JSON object."]);
      expect(errorsOf({ insights: { tracking: {} } })).to.deep.equal([
        "'portal.insights.tracking' is not a 'portal' setting."
      ]);
    });

    it('tells the browser to load nothing when the block sets nothing', () => {
      expect(config({ insights: {} }).identity().analytics).to.deep.equal(config({}).identity().analytics);
      expect(config({}).identity().analytics).to.deep.equal({
        googleTagManager: null,
        googleAnalytics: null,
        googleConsentMode: null,
        keepQueryParams: [],
        events: 'on'
      });
    });

    it('keeps both vendors with their IDs trimmed, the environment and every kept name, an OAuth answer’s included', () => {
      const analytics = {
        googleTagManager: { containerId: ' GTM-ABC123 ', environment: { auth: 'a1_b-2', preview: 'env-3' } },
        googleAnalytics: { measurementId: ' G-ABC123 ' },
        keepQueryParams: ['campaign_id', ' code ']
      };

      expect(config({ insights: { analytics } }).identity().analytics).to.deep.equal({
        googleTagManager: { containerId: 'GTM-ABC123', environment: { auth: 'a1_b-2', preview: 'env-3' } },
        googleAnalytics: { measurementId: 'G-ABC123' },
        googleConsentMode: null,
        keepQueryParams: ['campaign_id', 'code'],
        events: 'on'
      });
    });

    it('tells the browser to start the Google tags as denied, beside either vendor, both or neither', () => {
      const googleConsentMode = { default: 'denied' };
      const vendors = [
        {},
        { googleTagManager: { containerId: 'GTM-ABC123' } },
        { googleAnalytics: { measurementId: 'G-ABC123' } },
        { googleTagManager: { containerId: 'GTM-ABC123' }, googleAnalytics: { measurementId: 'G-ABC123' } }
      ];

      for (const set of vendors) {
        expect(
          config({ insights: { analytics: { ...set, googleConsentMode } } }).identity().analytics.googleConsentMode,
          JSON.stringify(set)
        ).to.deep.equal(googleConsentMode);
      }
    });

    it('refuses a consent mode that is not an object with default set to denied, each mistake by name', () => {
      const mode = 'portal.insights.analytics.googleConsentMode';
      const errorsFor = (googleConsentMode: unknown) => errorsOf({ insights: { analytics: { googleConsentMode } } });

      expect(errorsFor('denied')).to.deep.equal([`'${mode}' must be a JSON object with 'default'.`]);
      expect(errorsFor(true)).to.deep.equal([`'${mode}' must be a JSON object with 'default'.`]);
      expect(errorsFor({})).to.deep.equal([`'${mode}.default' is required.`]);
      expect(errorsFor({ default: 'granted' })).to.deep.equal([`'${mode}.default' must be 'denied'.`]);
      expect(errorsFor({ default: 'Denied', region: ['DE'] })).to.deep.equal([
        `'${mode}.region' is not a 'portal' setting.`,
        `'${mode}.default' must be 'denied'.`
      ]);
    });

    // What a build made with --no-analytics turns off is the flag's to say, never a line in the file.
    it('hands events to scripts in every config as written, and takes no setting that says otherwise', () => {
      expect(config({}).identity().analytics.events).to.equal('on');
      expect(errorsOf({ insights: { analytics: { events: 'off' } } })).to.deep.equal([
        "'portal.insights.analytics.events' is not a 'portal' setting."
      ]);
    });

    it('refuses a block, a vendor or an environment that is not an object, as a bare ID is the likely slip', () => {
      expect(errorsOf({ insights: { analytics: 'GTM-ABC123' } })).to.deep.equal([
        "'portal.insights.analytics' must be a JSON object."
      ]);
      expect(errorsOf({ insights: { analytics: { googleTagManager: 'GTM-ABC123' } } })).to.deep.equal([
        `'${gtm}' must be a JSON object with 'containerId'.`
      ]);
      expect(errorsOf({ insights: { analytics: { googleAnalytics: 'G-ABC123' } } })).to.deep.equal([
        `'${ga}' must be a JSON object with 'measurementId'.`
      ]);
      expect(
        errorsOf({ insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment: 'env-3' } } } })
      ).to.deep.equal([`'${gtm}.environment' must be a JSON object with 'auth' and 'preview'.`]);
    });

    it('requires each ID as a non-empty string, and leaves its format to the vendor', () => {
      expect(errorsOf({ insights: { analytics: { googleTagManager: {}, googleAnalytics: {} } } })).to.deep.equal([
        `'${gtm}.containerId' is required.`,
        `'${ga}.measurementId' is required.`
      ]);
      expect(
        errorsOf({
          insights: { analytics: { googleTagManager: { containerId: ' ' }, googleAnalytics: { measurementId: 1 } } }
        })
      ).to.deep.equal([
        `'${gtm}.containerId' must be a non-empty string.`,
        `'${ga}.measurementId' must be a non-empty string.`
      ]);
      expect(
        config({ insights: { analytics: { googleTagManager: { containerId: 'gtm-abc123' } } } }).identity().analytics
          .googleTagManager
      ).to.deep.equal({ containerId: 'gtm-abc123', environment: null });
    });

    it('requires both environment values as non-empty strings', () => {
      const withEnvironment = (environment: unknown) =>
        errorsOf({ insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment } } } });

      expect(withEnvironment({})).to.deep.equal([
        `'${gtm}.environment.auth' is required.`,
        `'${gtm}.environment.preview' is required.`
      ]);
      expect(withEnvironment({ auth: '', preview: 3 })).to.deep.equal([
        `'${gtm}.environment.auth' must be a non-empty string.`,
        `'${gtm}.environment.preview' must be a non-empty string.`
      ]);
    });

    it('names an unknown key beside a vendor or an environment like any other', () => {
      expect(
        errorsOf({
          insights: {
            analytics: {
              posthog: {},
              googleTagManager: {
                containerId: 'GTM-ABC123',
                serverUrl: 'x',
                environment: { auth: 'a', preview: 'env-1', url: 'x' }
              },
              googleAnalytics: { measurementId: 'G-ABC123', debug: true }
            }
          }
        })
      ).to.deep.equal([
        "'portal.insights.analytics.posthog' is not a 'portal' setting.",
        `'${gtm}.serverUrl' is not a 'portal' setting.`,
        `'${gtm}.environment.url' is not a 'portal' setting.`,
        `'${ga}.debug' is not a 'portal' setting.`
      ]);
    });

    it('takes a list of kept names, each a non-empty string', () => {
      expect(errorsOf({ insights: { analytics: { keepQueryParams: 'campaign_id' } } })).to.deep.equal([
        `'${keep}' must be a list of query parameter names.`
      ]);
      expect(errorsOf({ insights: { analytics: { keepQueryParams: ['', ' ', 1] } } })).to.deep.equal([
        `'${keep}[0]' must be a non-empty string.`,
        `'${keep}[1]' must be a non-empty string.`,
        `'${keep}[2]' must be a non-empty string.`
      ]);
    });

    it('reports every fault at once, unknown keys first', () => {
      expect(
        errorsOf({
          insights: {
            analytics: {
              posthog: {},
              googleTagManager: { containerId: '' },
              googleAnalytics: 'G-1',
              keepQueryParams: [1]
            }
          }
        })
      ).to.deep.equal([
        "'portal.insights.analytics.posthog' is not a 'portal' setting.",
        `'${gtm}.containerId' must be a non-empty string.`,
        `'${ga}' must be a JSON object with 'measurementId'.`,
        `'${keep}[0]' must be a non-empty string.`
      ]);
    });

    // A script such a build keeps may load a Google tag of its own, which has to start as denied there too.
    it('tells a build without analytics to load no vendor, ask no question and hand over no event, and keeps the consent default', () => {
      const analytics = {
        googleTagManager: { containerId: 'GTM-ABC123' },
        googleAnalytics: { measurementId: 'G-ABC123' },
        googleConsentMode: { default: 'denied' },
        keepQueryParams: ['campaign_id']
      };
      const portal = config({ insights: { analytics } });

      expect(portal.withoutAnalytics().identity()).to.deep.equal({
        ...portal.identity(),
        analytics: {
          googleTagManager: null,
          googleAnalytics: null,
          googleConsentMode: { default: 'denied' },
          keepQueryParams: ['campaign_id'],
          events: 'off'
        },
        feedback: null
      });
    });

    it('refuses a null block, and an environment without its auth value', () => {
      expect(errorsOf({ insights: { analytics: null } })).to.deep.equal([
        "'portal.insights.analytics' must be a JSON object."
      ]);
      expect(
        errorsOf({
          insights: {
            analytics: { googleTagManager: { containerId: 'GTM-ABC123', environment: { preview: 'env-3' } } }
          }
        })
      ).to.deep.equal([`'${gtm}.environment.auth' is required.`]);
    });

    it('keeps an empty list of names as none', () => {
      expect(
        config({ insights: { analytics: { keepQueryParams: [] } } }).identity().analytics.keepQueryParams
      ).to.deep.equal([]);
    });

    it('uses Google Analytics only with a measurement ID', () => {
      expect(config({}).usesGoogleAnalytics()).to.be.false;
      expect(
        config({ insights: { analytics: { googleTagManager: { containerId: 'GTM-ABC123' } } } }).usesGoogleAnalytics()
      ).to.be.false;
      expect(
        config({ insights: { analytics: { googleAnalytics: { measurementId: 'G-ABC123' } } } }).usesGoogleAnalytics()
      ).to.be.true;
    });

    // An answer is reported to Google Tag Manager and Google Analytics and to nothing else.
    it('ends each page with the question on a portal that sets either vendor, and on no other', () => {
      const asked = (block: unknown) => config(block).identity().feedback;
      const script = { src: 'https://cdn.example.com/widget.js', category: 'analytics' };

      for (const vendor of [
        { googleTagManager: { containerId: 'GTM-ABC123' } },
        { googleAnalytics: { measurementId: 'G-ABC123' } }
      ]) {
        expect(asked({ insights: { analytics: vendor } }), JSON.stringify(vendor)).to.deep.equal({
          question: 'Was this page helpful?',
          maxLength: 750
        });
      }
      expect(asked({})).to.be.null;
      expect(asked({ insights: { analytics: { googleConsentMode: { default: 'denied' } } } })).to.be.null;
      expect(asked({ scripts: [script] })).to.be.null;
    });

    describe('feedback', () => {
      const feedback = 'portal.insights.feedback';
      const vendors = [
        { googleTagManager: { containerId: 'GTM-ABC123' } },
        { googleAnalytics: { measurementId: 'G-ABC123' } }
      ];
      const nowhere = `'${feedback}' is set, but 'portal.insights.analytics' sets neither 'googleTagManager' nor 'googleAnalytics'. Set one of them, or remove 'feedback'.`;
      /** The block with `feedback` beside a vendor, so only the setting itself is at fault. */
      const beside = (given: unknown) => ({ insights: { analytics: vendors[0], feedback: given } });
      const asked = (block: unknown) => config(block).identity().feedback;

      it('asks nothing when set to false, with a vendor or without one', () => {
        for (const vendor of vendors) {
          expect(asked({ insights: { analytics: vendor, feedback: false } }), JSON.stringify(vendor)).to.be.null;
        }
        expect(asked({ insights: { feedback: false } })).to.be.null;
        expect(asked({ insights: { analytics: {}, feedback: false } })).to.be.null;
      });

      it('asks the question the block words, trimmed, beside either vendor, and takes a comment of 750 characters', () => {
        for (const vendor of vendors) {
          expect(
            asked({ insights: { analytics: vendor, feedback: { question: '  Did this page help?  ' } } }),
            JSON.stringify(vendor)
          ).to.deep.equal({ question: 'Did this page help?', maxLength: 750 });
        }
      });

      it('takes the comment limit the block sets, any whole number from 1 to 750', () => {
        for (const maxLength of [1, 100, 255, 750]) {
          expect(asked(beside({ question: 'Did this page help?', maxLength })), String(maxLength)).to.deep.equal({
            question: 'Did this page help?',
            maxLength
          });
        }
      });

      it('refuses a limit that is not a whole number from 1 to 750, a number in quotes included', () => {
        for (const maxLength of [0, 751, 1.5, -255, 7500, '255', true, null, [255]]) {
          expect(
            errorsOf(beside({ question: 'Did this page help?', maxLength })),
            JSON.stringify(maxLength)
          ).to.deep.equal([`'${feedback}.maxLength' must be a whole number from 1 to 750.`]);
        }
      });

      it('requires the question beside a limit too, and names both where both are at fault', () => {
        expect(errorsOf(beside({ maxLength: 255 }))).to.deep.equal([`'${feedback}.question' is required.`]);
        expect(errorsOf(beside({ question: ' ', maxLength: 0 }))).to.deep.equal([
          `'${feedback}.question' must be a non-empty string.`,
          `'${feedback}.maxLength' must be a whole number from 1 to 750.`
        ]);
      });

      // Left out, the question is dropped quietly on such a portal. Worded, it was asked for.
      it('refuses a worded question where no vendor is set, which a script or a consent mode is not', () => {
        const worded = { question: 'Did this page help?' };
        const script = { src: 'https://cdn.example.com/widget.js', category: 'analytics' };

        expect(errorsOf({ insights: { feedback: worded } })).to.deep.equal([nowhere]);
        expect(errorsOf({ insights: { analytics: {}, feedback: worded } })).to.deep.equal([nowhere]);
        expect(
          errorsOf({
            insights: {
              analytics: { googleConsentMode: { default: 'denied' }, keepQueryParams: ['campaign_id'] },
              feedback: worded
            }
          })
        ).to.deep.equal([nowhere]);
        expect(errorsOf({ insights: { feedback: worded }, scripts: [script] })).to.deep.equal([nowhere]);
      });

      it('refuses anything but false or an object, true included, with a vendor or without one', () => {
        const expected = [`'${feedback}' must be false, or a JSON object with 'question'.`];

        for (const given of [true, 'Was this page helpful?', null, 0, 750, [], ['Was this page helpful?']]) {
          expect(errorsOf(beside(given)), JSON.stringify(given)).to.deep.equal(expected);
          expect(errorsOf({ insights: { feedback: given } }), JSON.stringify(given)).to.deep.equal(expected);
        }
      });

      it('requires the question in an object, as a non-empty string', () => {
        expect(errorsOf(beside({}))).to.deep.equal([`'${feedback}.question' is required.`]);
        for (const question of ['', '   ', 7, true, null, ['Did this page help?']]) {
          expect(errorsOf(beside({ question })), JSON.stringify(question)).to.deep.equal([
            `'${feedback}.question' must be a non-empty string.`
          ]);
        }
      });

      it('names an unknown key in the object like any other, a switch included', () => {
        expect(errorsOf(beside({ question: 'Did this page help?', enabled: true }))).to.deep.equal([
          `'${feedback}.enabled' is not a 'portal' setting.`
        ]);
        expect(errorsOf(beside({ enabled: false, reasons: [] }))).to.deep.equal([
          `'${feedback}.enabled' is not a 'portal' setting.`,
          `'${feedback}.reasons' is not a 'portal' setting.`,
          `'${feedback}.question' is required.`
        ]);
      });

      it('reports its faults beside the analytics ones, and asks for a vendor once the rest is right', () => {
        expect(errorsOf({ insights: { analytics: { posthog: {} }, feedback: true } })).to.deep.equal([
          "'portal.insights.analytics.posthog' is not a 'portal' setting.",
          `'${feedback}' must be false, or a JSON object with 'question'.`
        ]);
        expect(errorsOf({ insights: { feedback: { question: '' } } })).to.deep.equal([
          `'${feedback}.question' must be a non-empty string.`
        ]);
        expect(errorsOf({ insights: { feedback: { question: 'Did this page help?' } } })).to.deep.equal([nowhere]);
      });

      // The flag is given to a build, and a file at fault is at fault in every build.
      it('asks nothing in a build without analytics, whatever the block words', () => {
        const worded = config(beside({ question: 'Did this page help?' }));

        expect(worded.identity().feedback).to.deep.equal({ question: 'Did this page help?', maxLength: 750 });
        expect(worded.withoutAnalytics().identity().feedback).to.be.null;
        expect(config(beside(false)).withoutAnalytics().identity().feedback).to.be.null;
      });
    });
  });

  describe('seo', () => {
    it('carries the verification value to the browser, or null without one', () => {
      expect(config({ seo: { googleSiteVerification: 'abc_123-XYZ' } }).identity().seo).to.deep.equal({
        googleSiteVerification: 'abc_123-XYZ'
      });
      expect(config({}).identity().seo).to.deep.equal({ googleSiteVerification: null });
    });

    it('refuses a block that is not an object, and a blank value', () => {
      expect(errorsOf({ seo: 'abc' })).to.deep.equal(["'portal.seo' must be a JSON object."]);
      expect(errorsOf({ seo: null })).to.deep.equal(["'portal.seo' must be a JSON object."]);
      expect(errorsOf({ seo: { foo: 1 } })).to.deep.equal(["'portal.seo.foo' is not a 'portal' setting."]);
      expect(errorsOf({ seo: { googleSiteVerification: ' ' } })).to.deep.equal([
        "'portal.seo.googleSiteVerification' must be a non-empty string."
      ]);
    });
  });

  describe('scripts', () => {
    const SETUP = 'https://cdn.example.com/setup.js';
    const WIDGET = 'https://cdn.example.com/widget.js';
    const refused = (path: string) =>
      `'${path}' must be an address starting with 'https://' and a host, with no spaces, for example ` +
      "'https://cdn.example.com/widget.js'.";

    it('lists none unless the block does', () => {
      expect(config({}).identity().scripts).to.be.empty;
    });

    it('tells the browser each address, in the order listed', () => {
      const scripts = [
        { src: SETUP, category: 'necessary' },
        { src: WIDGET, category: 'analytics' }
      ];

      expect(config({ scripts }).identity().scripts).to.deep.equal([{ src: SETUP }, { src: WIDGET }]);
    });

    it('must be a list', () => {
      for (const scripts of [WIDGET, { src: WIDGET }, null, 7]) {
        expect(errorsOf({ scripts }), JSON.stringify(scripts)).to.deep.equal([
          "'portal.scripts' must be a list of scripts."
        ]);
      }
    });

    it('takes each entry as an object, never a bare address', () => {
      for (const entry of [WIDGET, [WIDGET], null, 7]) {
        expect(errorsOf({ scripts: [entry] }), JSON.stringify(entry)).to.deep.equal([
          "'portal.scripts[0]' must be a JSON object with 'src' and 'category'."
        ]);
      }
    });

    // No category is assumed: --no-analytics drops a script by it, and a guess would drop one nobody meant to.
    it('asks for src and for category, and assumes neither', () => {
      expect(errorsOf({ scripts: [{}] })).to.deep.equal([
        "'portal.scripts[0].src' is required.",
        "'portal.scripts[0].category' is required."
      ]);
      expect(errorsOf({ scripts: [{ src: WIDGET }] })).to.deep.equal(["'portal.scripts[0].category' is required."]);
    });

    // Neither is a setting in this release: a file in static/ adds a tag that needs attributes of its own.
    it('names a key it does not know, integrity and attributes among them', () => {
      expect(
        errorsOf({
          scripts: [
            { src: WIDGET, category: 'analytics', integrity: 'sha384-abc', attributes: { 'data-site': 'acme' } }
          ]
        })
      ).to.deep.equal([
        "'portal.scripts[0].integrity' is not a 'portal' setting.",
        "'portal.scripts[0].attributes' is not a 'portal' setting."
      ]);
    });

    // The browser runs what it fetches, and a portal served over https blocks a script that is not.
    // A backslash reads as a slash to an address parser, which would take what follows it for the host.
    it('refuses an address that is not https, that names no host, or that holds a space', () => {
      for (const src of [
        'http://cdn.example.com/widget.js',
        'HTTP://cdn.example.com/widget.js',
        'https://',
        'https:///cdn.example.com/widget.js',
        'https://\\cdn.example.com/widget.js',
        'https://\\/cdn.example.com/widget.js',
        'https://cdn.example.com\\widget.js',
        'https:cdn.example.com/widget.js',
        'https://cdn.example.com/my widget.js',
        ' https://cdn.example.com/widget.js'
      ]) {
        expect(errorsOf({ scripts: [{ src, category: 'analytics' }] }), JSON.stringify(src)).to.deep.equal([
          refused('portal.scripts[0].src')
        ]);
      }
    });

    it('takes a file in the static directory, however its path is written, and tells the browser its place in the portal', () => {
      for (const src of ['static/js/widget.js', './static/js/widget.js', '.\\static\\js\\widget.js']) {
        expect(config({ scripts: [{ src, category: 'analytics' }] }).identity().scripts, src).to.deep.equal([
          { src: '/js/widget.js' }
        ]);
      }
    });

    it("names its files after the brand's, for the check that they are on disk", () => {
      const portal = config({
        brand: { favicon: 'static/favicon.ico' },
        scripts: [
          { src: WIDGET, category: 'analytics' },
          { src: 'static/js/widget.js', category: 'functional' },
          { src: 'static/js/setup.js', category: 'necessary' }
        ]
      });

      expect(portal.staticFiles().map((file) => file.portalPath())).to.deep.equal([
        '/favicon.ico',
        '/js/widget.js',
        '/js/setup.js'
      ]);
    });

    // One report names both, since a path that is no file here is often an address without its https://.
    it('refuses what is neither an https address nor a file in the static directory', () => {
      for (const src of [
        'js/widget.js',
        'static',
        'static/',
        'static/../widget.js',
        'static//widget.js',
        '/static/js/widget.js',
        '//cdn.example.com/widget.js',
        'cdn.example.com/widget.js',
        '',
        ' ',
        7,
        null
      ]) {
        expect(errorsOf({ scripts: [{ src, category: 'analytics' }] }), JSON.stringify(src)).to.deep.equal([
          "'portal.scripts[0].src' must be an address starting with 'https://', or a path relative to 'src' inside " +
            "the 'static' directory, for example 'https://cdn.example.com/widget.js' or 'static/analytics.js'."
        ]);
      }
    });

    it('takes one of four categories, and refuses any other', () => {
      for (const category of ['necessary', 'functional', 'analytics', 'marketing']) {
        expect(parse({ scripts: [{ src: WIDGET, category }] }).isOk(), category).to.be.true;
      }
      for (const category of ['Necessary', 'essential', '', 7, null]) {
        expect(errorsOf({ scripts: [{ src: WIDGET, category }] }), JSON.stringify(category)).to.deep.equal([
          "'portal.scripts[0].category' must be one of 'necessary', 'functional', 'analytics' or 'marketing'."
        ]);
      }
    });

    it('keeps only necessary and functional scripts without analytics, in their order, and tells the browser no category', () => {
      const at = (name: string) => `https://cdn.example.com/${name}.js`;
      const portal = config({
        scripts: [
          { src: at('pixel'), category: 'marketing' },
          { src: at('chat'), category: 'functional' },
          { src: 'static/js/banner.js', category: 'necessary' },
          { src: 'static/js/counter.js', category: 'analytics' }
        ]
      });

      expect(portal.identity().scripts).to.deep.equal([
        { src: at('pixel') },
        { src: at('chat') },
        { src: '/js/banner.js' },
        { src: '/js/counter.js' }
      ]);
      expect(portal.withoutAnalytics().identity().scripts).to.deep.equal([
        { src: at('chat') },
        { src: '/js/banner.js' }
      ]);
      expect(
        portal
          .withoutAnalytics()
          .staticFiles()
          .map((file) => file.portalPath())
      ).to.deep.equal(['/js/banner.js']);
    });

    it('reports every entry at once, each by its place in the list', () => {
      expect(
        errorsOf({
          scripts: [
            { src: WIDGET, category: 'analytics' },
            { src: 'http://cdn.example.com/a.js', category: 'analytics', defer: true },
            WIDGET
          ]
        })
      ).to.deep.equal([
        "'portal.scripts[1].defer' is not a 'portal' setting.",
        refused('portal.scripts[1].src'),
        "'portal.scripts[2]' must be a JSON object with 'src' and 'category'."
      ]);
    });

    it('keeps the address as it parses: the host in lowercase, and a query whole', () => {
      const scripts = [{ src: 'https://CDN.Example.com/widget.js?site=a%2Fb&v=2', category: 'analytics' }];

      expect(config({ scripts }).identity().scripts).to.deep.equal([
        { src: 'https://cdn.example.com/widget.js?site=a%2Fb&v=2' }
      ]);
    });
  });

  describe('pluginUrl', () => {
    const REFUSED =
      "'portal.pluginUrl' must be an address starting with 'https://' and a host, with no spaces, for example " +
      "'https://example.com/acme-plugin.zip'.";

    it('is absent unless the block gives one, so the plugin is bundled', () => {
      expect(config({}).pluginUrl()).to.be.null;
    });

    it('keeps an https address where the plugin is hosted', () => {
      expect(`${config({ pluginUrl: 'https://plugins.acme.test/calc.zip' }).pluginUrl()}`).to.equal(
        'https://plugins.acme.test/calc.zip'
      );
    });

    // It is handed to `npx context-plugins install`, which fetches and runs what it finds.
    it('refuses anything but an https address', () => {
      for (const pluginUrl of [
        'http://plugins.acme.test/calc.zip',
        '/__downloads/plugin.zip',
        'https://',
        'https://\\plugins.acme.test/calc.zip',
        'https:x.test',
        '',
        7
      ]) {
        expect(errorsOf({ pluginUrl }), JSON.stringify(pluginUrl)).to.deep.equal([REFUSED]);
      }
    });

    // A space would split the address in the install command a reader pastes into a shell.
    it('refuses an address with whitespace anywhere in it', () => {
      for (const pluginUrl of [
        'https://plugins.acme.test/my plugin.zip',
        'https://plugins.acme.test/calc.zip ',
        ' https://plugins.acme.test/calc.zip',
        'https://plugins.acme.test/calc.zip\n'
      ]) {
        expect(errorsOf({ pluginUrl }), JSON.stringify(pluginUrl)).to.deep.equal([REFUSED]);
      }
    });

    it('keeps the address as it parses: a query of several parameters whole, and a quote encoded', () => {
      const presigned = 'https://bucket.s3.amazonaws.com/calc.zip?X-Amz-Credential=a%2Fb&X-Amz-Signature=c';

      expect(`${config({ pluginUrl: presigned }).pluginUrl()}`).to.equal(presigned);
      expect(`${config({ pluginUrl: 'https://Plugins.Acme.test/"calc".zip' }).pluginUrl()}`).to.equal(
        'https://plugins.acme.test/%22calc%22.zip'
      );
    });

    it('is kept out of what the browser is told', () => {
      expect(config({ pluginUrl: 'https://plugins.acme.test/calc.zip' }).identity()).to.not.have.property('pluginUrl');
    });

    it('is serialised only when the block gives one', () => {
      expect(JSON.parse(JSON.stringify(config({ pluginUrl: 'https://p.test/a.zip' }))).pluginUrl).to.equal(
        'https://p.test/a.zip'
      );
      expect(JSON.parse(JSON.stringify(config({})))).to.not.have.property('pluginUrl');
    });
  });

  describe('identity', () => {
    it('resolves every file to its site URL and the address to its origin', () => {
      const portal = config({
        site: { name: 'My API', url: 'https://docs.example.com/', description: 'Docs' },
        brand: {
          logo: { light: 'static/images/logo.png', dark: 'static/images/logo-dark.png' },
          favicon: 'static/favicon.svg',
          colorMode: 'dark'
        },
        navigation: {
          links: [
            { label: 'Status', url: 'https://status.example.com' },
            { label: 'Changelog', url: '/changelog' }
          ]
        },
        ai: { pageActions: false }
      });

      expect(portal.identity()).to.deep.equal({
        name: 'My API',
        description: 'Docs',
        siteUrl: 'https://docs.example.com',
        logo: { light: '/images/logo.png', dark: '/images/logo-dark.png' },
        favicon: { url: '/favicon.svg', type: 'image/svg+xml' },
        colorMode: 'dark',
        links: [
          { label: 'Status', url: 'https://status.example.com', external: true },
          { label: 'Changelog', url: '/changelog', external: false }
        ],
        showLogoAndName: true,
        whiteLabel: false,
        pageActions: false,
        analytics: {
          googleTagManager: null,
          googleAnalytics: null,
          googleConsentMode: null,
          keepQueryParams: [],
          events: 'on'
        },
        feedback: null,
        seo: { googleSiteVerification: null },
        scripts: []
      });
    });

    it('reports absent settings as null rather than leaving them out', () => {
      expect(PortalConfig.scaffolded({ name: 'My API', description: null }).identity()).to.deep.equal({
        name: 'My API',
        description: null,
        siteUrl: null,
        logo: null,
        favicon: null,
        colorMode: 'both',
        links: [],
        showLogoAndName: true,
        whiteLabel: false,
        pageActions: true,
        analytics: {
          googleTagManager: null,
          googleAnalytics: null,
          googleConsentMode: null,
          keepQueryParams: [],
          events: 'on'
        },
        feedback: null,
        seo: { googleSiteVerification: null },
        scripts: []
      });
    });

    // One image serves both modes, so the browser is told the same address twice rather than
    // having to know that a missing dark variant means the light one.
    it('names one logo for both modes when the block names one', () => {
      expect(config({ brand: { logo: 'static/logo.svg' } }).identity().logo).to.deep.equal({
        light: '/logo.svg',
        dark: '/logo.svg'
      });
    });

    it("passes an address through as it parses, next to a file's place in the portal", () => {
      const identity = config({
        brand: { logo: { light: 'static/images/logo.png', dark: 'https://CDN.Example.com/logo-dark.svg?v=2' } }
      }).identity();

      expect(identity.logo).to.deep.equal({
        light: '/images/logo.png',
        dark: 'https://cdn.example.com/logo-dark.svg?v=2'
      });
      expect(identity.favicon).to.deep.equal({ url: '/images/logo.png', type: 'image/png' });
    });

    it('names one address for both modes, and for the favicon, when the block names one', () => {
      const identity = config({ brand: { logo: 'https://cdn.example.com/logo.svg' } }).identity();

      expect(identity.logo).to.deep.equal({
        light: 'https://cdn.example.com/logo.svg',
        dark: 'https://cdn.example.com/logo.svg'
      });
      expect(identity.favicon).to.deep.equal({ url: 'https://cdn.example.com/logo.svg', type: 'image/svg+xml' });
    });

    it('takes the favicon from the light logo when the block names none', () => {
      const favicon = config({ brand: { logo: { light: 'static/light.png', dark: 'static/dark.png' } } }).identity()
        .favicon;

      expect(favicon).to.deep.equal({ url: '/light.png', type: 'image/png' });
    });

    it('types the favicon by its extension, whatever its case, and leaves an unknown one untyped', () => {
      const typeOf = (favicon: string) => config({ brand: { favicon } }).identity().favicon?.type;

      expect(typeOf('static/favicon.ICO')).to.equal('image/x-icon');
      expect(typeOf('static/icons/app.jpeg')).to.equal('image/jpeg');
      expect(typeOf('static/favicon.bmp')).to.be.null;
      expect(typeOf('static/favicon')).to.be.null;
      // A leading dot names a hidden file, not an extension.
      expect(typeOf('static/.png')).to.be.null;
    });

    it('types a favicon at an address by the extension of its path, past any query or fragment', () => {
      const typeOf = (favicon: string) => config({ brand: { favicon } }).identity().favicon?.type;

      expect(typeOf('https://cdn.example.com/favicon.svg?v=3')).to.equal('image/svg+xml');
      expect(typeOf('https://cdn.example.com/icons/app.ICO#top')).to.equal('image/x-icon');
      expect(typeOf('https://cdn.example.com/icon?format=.png')).to.be.null;
      expect(typeOf('https://cdn.example.com')).to.be.null;
    });
  });

  describe('scaffolded', () => {
    it('spells out every default but white labelling, so the block shows what can be set', () => {
      expect(JSON.parse(JSON.stringify(PortalConfig.scaffolded(suggested)))).to.deep.equal({
        site: { name: 'Spec Title', description: 'What the spec says.' },
        brand: { colors: {}, colorMode: 'both' },
        navigation: { links: [], showLogoAndName: true },
        ai: { pageActions: true }
      });
    });

    // An explicit default and an absent key have to produce the same portal.
    it('writes a block that reads back as the portal an empty block makes', () => {
      const written = JSON.parse(JSON.stringify(PortalConfig.scaffolded(suggested)));

      expect(JSON.stringify(config(written, null))).to.equal(JSON.stringify(config({})));
    });

    it('serialises what the block was given, as written', () => {
      const block = {
        site: { name: 'Calc', url: 'https://docs.test' },
        brand: {
          logo: { light: './static/light.svg', dark: 'static/dark.svg' },
          favicon: 'static/favicon.ico',
          colors: { primary: '#1d4ed8' },
          colorMode: 'light'
        },
        navigation: { links: [{ label: 'Status', url: 'https://status.test' }], showLogoAndName: false },
        ai: { pageActions: false }
      };

      expect(JSON.parse(JSON.stringify(config(block, null)))).to.deep.equal(block);
    });

    it('serialises an address as written, not as it parses', () => {
      const brand = {
        logo: { light: 'static/light.svg', dark: 'HTTPS://CDN.Example.com/dark.svg' },
        favicon: 'https://cdn.example.com/favicon.ico?v=3',
        colors: {},
        colorMode: 'both'
      };

      expect(JSON.parse(JSON.stringify(config({ brand }))).brand).to.deep.equal(brand);
    });
  });
});
