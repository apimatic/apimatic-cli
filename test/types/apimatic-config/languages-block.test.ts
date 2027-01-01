import { expect } from 'chai';
import { ConfigFinding } from '../../../src/types/apimatic-config/document';
import {
  buildLanguageEntry,
  declaredPackage,
  namesNone,
  PluginLanguages,
  withLanguage
} from '../../../src/types/apimatic-config/languages-block';
import {
  CSharpPackageConfiguration,
  GitConfiguration,
  PackageConfigurationForLanguage,
  PackageSettingsState
} from '../../../src/types/publish/package-settings-configuration';
import { SemVersion } from '../../../src/types/publish/version';
import { Language } from '../../../src/types/sdk/generate';

const gitConfig = (repositoryName: string, branch = 'main'): GitConfiguration => ({
  isEnabled: true,
  credentialsId: 'creds',
  repositoryName,
  branch
});

const VERSION = SemVersion.tryCreate('1.2.3')._unsafeUnwrap();

const CSHARP_CONFIGURATION = {
  packageId: 'Acme.Payments.Sdk',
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
} satisfies CSharpPackageConfiguration;

describe('buildLanguageEntry', () => {
  describe('source', () => {
    it('resolves a repository name against GitHub', () => {
      const result = buildLanguageEntry(Language.CSHARP, gitConfig('acme/acme-payments-csharp'), undefined, VERSION);

      expect(result.publishing?.source).to.deep.equal({
        repositoryUrl: 'https://github.com/acme/acme-payments-csharp',
        branch: 'main'
      });
    });

    it('omits the branch when the profile does not name one', () => {
      const result = buildLanguageEntry(Language.GO, gitConfig('acme/sdk', ''), undefined, VERSION);

      expect(result.publishing?.source?.branch).to.be.undefined;
    });

    it('omits the source when the profile has no git configuration', () => {
      expect(buildLanguageEntry(Language.CSHARP, undefined, undefined, VERSION).publishing?.source).to.be.undefined;
    });

    it('omits the source when the repository name is blank', () => {
      expect(buildLanguageEntry(Language.CSHARP, gitConfig('   '), undefined, VERSION).publishing?.source).to.be
        .undefined;
    });
  });

  // The service reads the package's name out of the configuration, so it is written through as the
  // profile holds it rather than picked apart into a name this CLI chose a shape for.
  describe('package configuration', () => {
    it('writes the profile configuration as it stands', () => {
      const result = buildLanguageEntry(Language.CSHARP, gitConfig('acme/sdk'), CSHARP_CONFIGURATION, VERSION);

      expect(result.publishing?.packageConfiguration).to.deep.equal(CSHARP_CONFIGURATION);
    });

    it('carries each language its own shape', () => {
      const npm = { name: '@acme/sdk' } as PackageConfigurationForLanguage[Language.TYPESCRIPT];

      const result = buildLanguageEntry(Language.TYPESCRIPT, gitConfig('acme/sdk'), npm, VERSION);

      expect(result.publishing?.packageConfiguration).to.deep.equal(npm);
    });

    // Written even when nothing was released: it says how the package is set up, not that one
    // exists, and the service requires it beside any publishing block.
    it('writes the configuration for a source-only publish', () => {
      const result = buildLanguageEntry(Language.CSHARP, gitConfig('acme/sdk'), CSHARP_CONFIGURATION, undefined);

      expect(result.publishing?.packageConfiguration).to.deep.equal(CSHARP_CONFIGURATION);
      expect(result.publishing?.package).to.be.undefined;
    });

    it('omits the configuration when the profile has none', () => {
      const result = buildLanguageEntry(Language.CSHARP, gitConfig('acme/sdk'), undefined, VERSION);

      expect(result.publishing?.packageConfiguration).to.be.undefined;
    });
  });

  // The version rides in `package`, which is all a release records: the name is in the
  // configuration, so there is nothing else for it to carry.
  describe('release', () => {
    it('records the published version and nothing else', () => {
      const result = buildLanguageEntry(Language.CSHARP, gitConfig('acme/sdk'), CSHARP_CONFIGURATION, VERSION);

      expect(result.publishing?.package).to.deep.equal({ version: '1.2.3' });
    });

    it('records no release when nothing was published', () => {
      const result = buildLanguageEntry(Language.PYTHON, gitConfig('acme/sdk'), undefined, undefined);

      expect(result.publishing?.package).to.be.undefined;
    });
  });
});

describe('withLanguage', () => {
  const recorded: PluginLanguages = {
    [Language.CSHARP]: {
      publishing: {
        source: { repositoryUrl: 'https://github.com/acme/sdk', branch: 'main' },
        package: { version: '1.0.0' },
        packageConfiguration: CSHARP_CONFIGURATION
      }
    }
  };

  const publishedWith = (packageSettings: PackageSettingsState, configuration?: CSharpPackageConfiguration) =>
    withLanguage(
      recorded,
      Language.CSHARP,
      buildLanguageEntry(Language.CSHARP, gitConfig('acme/sdk'), configuration, undefined),
      packageSettings
    )[Language.CSHARP]?.publishing;

  it('keeps the recorded release a source-only publish did not write', () => {
    expect(publishedWith('configured', CSHARP_CONFIGURATION)?.package).to.deep.equal({ version: '1.0.0' });
  });

  it('writes the configuration the profile holds', () => {
    const renamed = { ...CSHARP_CONFIGURATION, packageId: 'Acme.Payments.Sdk.V2' };

    expect(publishedWith('configured', renamed)?.packageConfiguration).to.deep.equal(renamed);
  });

  it('keeps the recorded configuration when the profile has none', () => {
    expect(publishedWith('absent')?.packageConfiguration).to.deep.equal(CSHARP_CONFIGURATION);
  });

  it('drops the recorded configuration when the profile turned the settings off', () => {
    expect(publishedWith('disabled')?.packageConfiguration).to.be.undefined;
  });

  it('records a language the file does not yet carry', () => {
    const entry = buildLanguageEntry(Language.PYTHON, gitConfig('acme/sdk-python'), undefined, VERSION);

    const languages = withLanguage({}, Language.PYTHON, entry, 'absent');

    expect(languages[Language.PYTHON]?.publishing?.package).to.deep.equal({ version: '1.2.3' });
    expect(languages[Language.CSHARP]).to.be.undefined;
  });
});

describe('declaredPackage', () => {
  it('answers the configuration and the version as the entry wrote them', () => {
    const entry = { publishing: { packageConfiguration: CSHARP_CONFIGURATION, package: { version: '1.2.3' } } };

    expect(declaredPackage(entry)).to.deep.equal({ configuration: CSHARP_CONFIGURATION, version: '1.2.3' });
  });

  it('judges neither value, which the engine checks', () => {
    const entry = { publishing: { packageConfiguration: 'Acme.Payments.Sdk', package: { version: 2 } } };

    expect(declaredPackage(entry)).to.deep.equal({ configuration: 'Acme.Payments.Sdk', version: 2 });
  });

  it('answers neither for an entry that declares none, or whose blocks are not objects', () => {
    const neither = { configuration: undefined, version: undefined };

    for (const entry of [undefined, {}, 'csharp', { publishing: {} }, { publishing: 'nuget' }]) {
      expect(declaredPackage(entry)).to.deep.equal(neither);
    }
    expect(declaredPackage({ publishing: { package: '1.2.3' } })).to.deep.equal(neither);
  });
});

describe('namesNone', () => {
  const WRONG_SHAPE: ConfigFinding = { block: 'languages', field: 'languages', problem: 'is not a JSON object' };

  it('is true for a missing block and for an empty one', () => {
    expect(namesNone(undefined, [])).to.be.true;
    expect(namesNone({}, [])).to.be.true;
  });

  it('is false for a block that names a language', () => {
    expect(namesNone({ typescript: {} }, [])).to.be.false;
  });

  it('is false for a block of the wrong shape, which its findings report instead', () => {
    expect(namesNone(undefined, [WRONG_SHAPE])).to.be.false;
  });
});
