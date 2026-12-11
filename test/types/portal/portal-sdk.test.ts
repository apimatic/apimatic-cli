import { expect } from 'chai';
import { PortalSdk } from '../../../src/types/portal/portal-sdk';
import { Language } from '../../../src/types/sdk/generate';

describe('PortalSdk', () => {
  const released = (language: Language, packageConfiguration: object) =>
    PortalSdk.fromEntry(language, {
      publishing: { package: { version: '2.1.0' }, packageConfiguration }
    }).publishedPackage();

  it('reads a wanted language with no publishing record as nothing recorded', () => {
    const sdk = PortalSdk.fromEntry(Language.TYPESCRIPT, {});

    expect(sdk.language).to.equal(Language.TYPESCRIPT);
    expect(sdk.sourceRepository()).to.be.null;
    expect(sdk.publishedPackage()).to.be.null;
  });

  it('keeps the source repository a publish recorded', () => {
    const sdk = PortalSdk.fromEntry(Language.PYTHON, {
      publishing: { source: { repositoryUrl: 'https://github.com/acme/calc-py', branch: 'main' } }
    });

    expect(`${sdk.sourceRepository()}`).to.equal('https://github.com/acme/calc-py');
  });

  describe('the released package, at its public registry', () => {
    it('is on npm for TypeScript, keeping a scoped name as npm addresses it', () => {
      const published = released(Language.TYPESCRIPT, { name: '@acme/calculator' });

      expect(published?.name).to.equal('@acme/calculator');
      expect(published?.registry).to.equal('npm');
      expect(`${published?.url}`).to.equal('https://www.npmjs.com/package/@acme/calculator');
      expect(published?.install).to.equal('npm install @acme/calculator');
    });

    it('is on PyPI for Python', () => {
      const published = released(Language.PYTHON, { name: 'acme-calculator' });

      expect(published?.registry).to.equal('PyPI');
      expect(`${published?.url}`).to.equal('https://pypi.org/project/acme-calculator/');
      expect(published?.install).to.equal('pip install acme-calculator');
    });

    it('is on NuGet for C#, named by its package id', () => {
      const published = released(Language.CSHARP, { packageId: 'Acme.Calculator', title: 'Calculator' });

      expect(published?.name).to.equal('Acme.Calculator');
      expect(published?.registry).to.equal('NuGet');
      expect(`${published?.url}`).to.equal('https://www.nuget.org/packages/Acme.Calculator');
      expect(published?.install).to.equal('dotnet add package Acme.Calculator');
    });

    // Maven has no command that adds a dependency, so the card shows Gradle's line, pinned to the release.
    it('is on Maven Central for Java, named by its group and artifact ids', () => {
      const published = released(Language.JAVA, { groupId: 'io.acme', artifactId: 'calculator', name: 'Calculator' });

      expect(published?.name).to.equal('io.acme:calculator');
      expect(published?.registry).to.equal('Maven Central');
      expect(`${published?.url}`).to.equal('https://central.sonatype.com/artifact/io.acme/calculator');
      expect(published?.install).to.equal('implementation("io.acme:calculator:2.1.0")');
    });

    it('is on Packagist for PHP, named by its vendor and project', () => {
      const published = released(Language.PHP, { vendorName: 'acme', projectName: 'calculator', type: 'library' });

      expect(published?.name).to.equal('acme/calculator');
      expect(published?.registry).to.equal('Packagist');
      expect(`${published?.url}`).to.equal('https://packagist.org/packages/acme/calculator');
      expect(published?.install).to.equal('composer require acme/calculator');
    });

    it('encodes what an address cannot carry as it is', () => {
      expect(`${released(Language.PYTHON, { name: 'calc tools' })?.url}`).to.equal(
        'https://pypi.org/project/calc%20tools/'
      );
    });
  });

  describe('reads as not released', () => {
    it('without a recorded version, which a source-only publish leaves out', () => {
      const sdk = PortalSdk.fromEntry(Language.TYPESCRIPT, {
        publishing: { packageConfiguration: { name: '@acme/calculator' } }
      });

      expect(sdk.publishedPackage()).to.be.null;
    });

    it('when the configuration does not name the package', () => {
      expect(released(Language.TYPESCRIPT, { description: 'A calculator.' })).to.be.null;
      expect(released(Language.CSHARP, { name: 'Acme.Calculator' })).to.be.null;
      expect(released(Language.PYTHON, { name: '  ' })).to.be.null;
      expect(released(Language.JAVA, { groupId: 'io.acme', artifactId: '' })).to.be.null;
      expect(released(Language.JAVA, { artifactId: 'calculator' })).to.be.null;
      expect(released(Language.PHP, { vendorName: 'acme', projectName: ' ' })).to.be.null;
      expect(released(Language.PHP, { projectName: 'calculator' })).to.be.null;
    });

    it('for a language with no registry the portal knows', () => {
      expect(released(Language.GO, { packageName: 'calculator' })).to.be.null;
    });
  });

  // The document checks the entry and its record are objects; below that the portal reads leniently.
  it('reads a field of the wrong shape as not recorded', () => {
    const sdk = PortalSdk.fromEntry(Language.TYPESCRIPT, {
      publishing: { source: 'github.com/acme/calc', package: { version: 2 }, packageConfiguration: { name: 7 } }
    });

    expect(sdk.sourceRepository()).to.be.null;
    expect(sdk.publishedPackage()).to.be.null;
    expect(
      PortalSdk.fromEntry(Language.TYPESCRIPT, {
        publishing: { source: { repositoryUrl: 'not a url' } }
      }).sourceRepository()
    ).to.be.null;
  });
});
