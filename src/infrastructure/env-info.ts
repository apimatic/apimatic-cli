import os from 'os';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs-extra';
import { DirectoryPath } from '../types/file/directoryPath.js';

/** `APIMATIC_ENGINE_URL` without the spaces or the pair of quotes that cmd.exe's `set` and Docker env files keep around a value. */
function selfHostedEngineSetting(): string {
  const setting = process.env.APIMATIC_ENGINE_URL?.trim() ?? '';
  return setting.replace(/^(["'])(.*)\1$/, '$2');
}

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

  /** A blank `APIMATIC_ENGINE_URL` counts as unset, which is how a pipeline passes a variable it has no value for. */
  public isSelfHosted(): boolean {
    return selfHostedEngineSetting() !== '';
  }

  /** Undefined unless the setting is an http or https URL; one holding a username or password is refused, not called without them. */
  public selfHostedEngineUrl(): string | undefined {
    const setting = selfHostedEngineSetting();
    if (!URL.canParse(setting)) {
      return undefined;
    }
    const url = new URL(setting);
    const callable = ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === '';
    // The parsed form with single slashes: the two HTTP clients each read a scheme's case and a doubled slash their own way.
    return callable ? url.origin + url.pathname.replace(/\/{2,}/g, '/') : undefined;
  }

  public getBaseUrl(): string | undefined {
    const engineUrl = this.selfHostedEngineUrl();
    if (engineUrl) {
      return engineUrl;
    }
    if (EnvInfo.cachedBaseUrl) {
      return EnvInfo.cachedBaseUrl;
    }
    const envBaseUrls = process.env.APIMATIC_BASE_URL;
    if (envBaseUrls) {
      EnvInfo.cachedBaseUrl = envBaseUrls.split(';')[0];
    }
    return EnvInfo.cachedBaseUrl;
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
