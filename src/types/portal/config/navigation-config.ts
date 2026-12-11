import { err, ok, Result } from 'neverthrow';
import { allOf, namespace, optionalBoolean, Parsed, unknownKeys } from './fields.js';
import { Link } from './link.js';

const KNOWN = ['links', 'showLogoAndName'];

export class NavigationConfig {
  private constructor(private readonly links: Link[], private readonly logoAndName: boolean) {}

  public static readonly defaults = new NavigationConfig([], true);

  public static parse(value: unknown, path: string): Parsed<NavigationConfig> {
    return namespace(value, path).andThen((data) =>
      allOf(
        unknownKeys(data, KNOWN, path),
        Result.combineWithAllErrors([
          NavigationConfig.parseLinks(data.links, `${path}.links`),
          optionalBoolean(data.showLogoAndName, `${path}.showLogoAndName`, NavigationConfig.defaults.logoAndName)
        ])
      ).map(([links, logoAndName]) => new NavigationConfig(links, logoAndName))
    );
  }

  public headerLinks(): Link[] {
    return [...this.links];
  }

  /** Whether the portal's bar shows the logo and the site name; a header file may carry them instead. */
  public showsLogoAndName(): boolean {
    return this.logoAndName;
  }

  public toJSON(): { links: ReturnType<Link['toJSON']>[]; showLogoAndName: boolean } {
    return { links: this.links.map((link) => link.toJSON()), showLogoAndName: this.logoAndName };
  }

  private static parseLinks(value: unknown, path: string): Parsed<Link[]> {
    if (value === undefined) {
      return ok([]);
    }
    if (!Array.isArray(value)) {
      return err([`'${path}' must be a list of links.`]);
    }
    return Result.combineWithAllErrors(value.map((link, index) => Link.parse(link, `${path}[${index}]`))).mapErr(
      (errors) => errors.flat()
    );
  }
}
