import { UrlPath } from '../file/urlPath.js';
import { PackageConfigurationForLanguage } from '../publish/package-settings-configuration.js';
import { Language } from '../sdk/generate.js';

/** A released SDK package, as its public registry lists it. */
export interface PublishedPackage {
  name: string;
  registry: string;
  url: UrlPath;
  install: string;
}

/** The text a package configuration holds, by field: trimmed, with a blank or non-text field left out. */
type PackageFields<L extends Language> = {
  readonly [Field in keyof PackageConfigurationForLanguage[L]]?: string;
};

type PackageResolver<L extends Language> = (fields: PackageFields<L>, version: string) => PublishedPackage | null;

// The public registry of each language the portal supports; a private one is not told apart.
const RESOLVERS: { [L in Language]?: PackageResolver<L> } = {
  [Language.TYPESCRIPT]: ({ name }) => {
    if (name === undefined) {
      return null;
    }
    return {
      name,
      registry: 'npm',
      url: new UrlPath(`https://www.npmjs.com/package/${encodeURI(name)}`),
      install: `npm install ${name}`
    };
  },
  [Language.PYTHON]: ({ name }) => {
    if (name === undefined) {
      return null;
    }
    return {
      name,
      registry: 'PyPI',
      url: new UrlPath(`https://pypi.org/project/${encodeURIComponent(name)}/`),
      install: `pip install ${name}`
    };
  },
  [Language.CSHARP]: ({ packageId }) => {
    if (packageId === undefined) {
      return null;
    }
    return {
      name: packageId,
      registry: 'NuGet',
      url: new UrlPath(`https://www.nuget.org/packages/${encodeURIComponent(packageId)}`),
      install: `dotnet add package ${packageId}`
    };
  },
  [Language.JAVA]: ({ groupId, artifactId }, version) => {
    if (groupId === undefined || artifactId === undefined) {
      return null;
    }
    return {
      name: `${groupId}:${artifactId}`,
      registry: 'Maven Central',
      url: new UrlPath(
        `https://central.sonatype.com/artifact/${encodeURIComponent(groupId)}/${encodeURIComponent(artifactId)}`
      ),
      install: `implementation("${groupId}:${artifactId}:${version}")`
    };
  },
  [Language.PHP]: ({ vendorName, projectName }) => {
    if (vendorName === undefined || projectName === undefined) {
      return null;
    }
    return {
      name: `${vendorName}/${projectName}`,
      registry: 'Packagist',
      url: new UrlPath(
        `https://packagist.org/packages/${encodeURIComponent(vendorName)}/${encodeURIComponent(projectName)}`
      ),
      install: `composer require ${vendorName}/${projectName}`
    };
  }
};

/** Null when the configuration does not name the package, which the backend's validation reports. */
export function publishedPackage(
  language: Language,
  configuration: Readonly<Record<string, unknown>>,
  version: string
): PublishedPackage | null {
  const resolve = RESOLVERS[language];
  if (resolve === undefined) {
    return null;
  }
  const fields = textFields(configuration);
  return resolve(fields, version);
}

/** Keeps the fields that hold text, trimmed; a blank or non-text field is left out. */
function textFields(configuration: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const fields: Record<string, string> = {};
  for (const [field, value] of Object.entries(configuration)) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length > 0) {
      fields[field] = text;
    }
  }
  return fields;
}
