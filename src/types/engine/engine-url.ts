import { UrlPath } from '../file/urlPath.js';

export type EngineUrlHandlers<T> = {
  none(): T;
  unusable(): T;
  url(address: UrlPath): T;
};

export class EngineUrl {
  private static readonly NONE = new EngineUrl(false, undefined);
  private static readonly UNUSABLE = new EngineUrl(true, undefined);

  private constructor(private readonly selfHosted: boolean, private readonly address: UrlPath | undefined) {}

  public static fromSetting(setting: string | undefined): EngineUrl {
    // cmd.exe's `set` and Docker env files keep the spaces and the pair of quotes around a value.
    const value = (setting?.trim() ?? '').replace(/^(["'])(.*)\1$/, '$2').trim();
    // A blank value counts as unset, which is how a pipeline passes a variable it has no value for.
    if (value === '') {
      return EngineUrl.NONE;
    }
    if (!URL.canParse(value)) {
      return EngineUrl.UNUSABLE;
    }
    const url = new URL(value);
    // One holding a username or password is refused, not called without them.
    if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '') {
      return EngineUrl.UNUSABLE;
    }
    // The parsed form with single slashes: the two HTTP clients each read a scheme's case and a doubled slash their own way.
    return new EngineUrl(true, new UrlPath(url.origin + url.pathname.replace(/\/{2,}/g, '/')));
  }

  public isSelfHosted(): boolean {
    return this.selfHosted;
  }

  public match<T>(handlers: EngineUrlHandlers<T>): T {
    if (this.address !== undefined) {
      return handlers.url(this.address);
    }
    return this.selfHosted ? handlers.unusable() : handlers.none();
  }
}
