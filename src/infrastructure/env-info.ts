import os from 'os';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs-extra';
import { DirectoryPath } from '../types/file/directoryPath.js';
import { EngineUrl } from '../types/engine/engine-url.js';

export const ENGINE_URL_VARIABLE = 'APIMATIC_ENGINE_URL';

class EnvInfo {
  private static cachedCliVersion: string | null = null;
  private static cachedUserAgent: string | null = null;
  private static cachedBaseUrl: string | undefined;
  private static cachedAuthBaseUrl: string | undefined;
  private static cachedPublishingBaseUrl: string | undefined;

  public getUserAgent(shell: string): string {
    if (!EnvInfo.cachedUserAgent) {
      const osInfo = `${os.platform()} ${os.release()}`;
      const engine = 'Node.js';
      const engineVersion = process.version;
      EnvInfo.cachedUserAgent = `APIMATIC CLI/${this.getCLIVersion()} - (OS: ${osInfo}, Engine: ${engine}/${engineVersion}, Shell: ${shell})`;
    }
    return EnvInfo.cachedUserAgent;
  }

  public getCLIVersion(): string {
    if (EnvInfo.cachedCliVersion) {
      return EnvInfo.cachedCliVersion;
    }

    try {
      const pkgPath = join(this.packageRoot().toString(), 'package.json');
      const pkgJson = fs.readFileSync(pkgPath, 'utf-8');
      const pkg = JSON.parse(pkgJson);
      const version = pkg.version || 'unknown';
      EnvInfo.cachedCliVersion = version;
      return version;
    } catch {
      return 'unknown';
    }
  }

  /** Where the CLI is installed: the directory holding its `package.json` and what it ships. */
  public packageRoot(): DirectoryPath {
    // This file sits two levels down, in `lib/infrastructure/` or, under tsx, `src/infrastructure/`.
    return new DirectoryPath(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  }

  public engineUrl(): EngineUrl {
    return EngineUrl.fromSetting(process.env[ENGINE_URL_VARIABLE]);
  }

  public getBaseUrl(): string | undefined {
    return this.engineUrl().match<string | undefined>({
      none: () => {
        if (EnvInfo.cachedBaseUrl) {
          return EnvInfo.cachedBaseUrl;
        }
        const envBaseUrls = process.env.APIMATIC_BASE_URL;
        if (envBaseUrls) {
          EnvInfo.cachedBaseUrl = envBaseUrls.split(';')[0];
        }
        return EnvInfo.cachedBaseUrl;
      },
      // Unreachable through a command, which the prerun hook stops first; never fall back to the platform.
      unusable: () => {
        throw new Error(`getBaseUrl: the prerun hook lets no unusable ${ENGINE_URL_VARIABLE} through.`);
      },
      url: (address) => address.toString()
    });
  }

  public getAuthBaseUrl(): string | undefined {
    if (EnvInfo.cachedAuthBaseUrl) {
      return EnvInfo.cachedAuthBaseUrl;
    }
    const envBaseUrls = process.env.APIMATIC_BASE_URL;
    if (envBaseUrls) {
      const baseUrls = envBaseUrls.split(';');
      EnvInfo.cachedAuthBaseUrl = baseUrls.length === 3 ? baseUrls[1] : undefined;
    }
    return EnvInfo.cachedAuthBaseUrl;
  }

  public getPublishingBaseUrl(): string | undefined {
    if (EnvInfo.cachedPublishingBaseUrl) {
      return EnvInfo.cachedPublishingBaseUrl;
    }
    const envBaseUrls = process.env.APIMATIC_BASE_URL;
    if (envBaseUrls) {
      const baseUrls = envBaseUrls.split(';');
      EnvInfo.cachedPublishingBaseUrl = baseUrls.length === 3 ? baseUrls[2] : undefined;
    }
    return EnvInfo.cachedPublishingBaseUrl;
  }
}
export const envInfo = new EnvInfo();
