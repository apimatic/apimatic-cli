import { err, ok, Result } from 'neverthrow';
import { isJsonObject } from '../../../utils/json-utils.js';
import { listedInProse } from '../../../utils/string-utils.js';
import { UrlPath } from '../../file/urlPath.js';
import { unknownFieldErrors } from '../unknown-fields.js';

export type Parsed<T> = Result<T, string[]>;

// The URL parser also takes `https:example.com`, which a browser on an https site reads as a
// path of that site.
export function isWebAddress(text: string): boolean {
  return /^https?:\/\//i.test(text) && UrlPath.create(text) !== undefined;
}

export function namespace(value: unknown, path: string): Parsed<Record<string, unknown>> {
  if (value === undefined) {
    return ok({});
  }
  return isJsonObject(value) ? ok(value) : err([`'${path}' must be a JSON object.`]);
}

export function unknownKeys(data: Record<string, unknown>, known: readonly string[], path: string): string[] {
  return unknownFieldErrors(data, new Set(known), (key) => `'${path}.${key}' is not a 'portal' setting.`);
}

/**
 * Every error at once, unknown keys first, so one edit fixes the file. `fields` is what
 * `Result.combineWithAllErrors` makes of the field parsers.
 */
export function allOf<T>(unknown: string[], fields: Result<T, string[][]>): Parsed<T> {
  if (fields.isErr()) {
    return err([...unknown, ...fields.error.flat()]);
  }
  return unknown.length > 0 ? err(unknown) : ok(fields.value);
}

export interface LightDark<T> {
  light: T;
  dark: T;
  /** Written once for both modes, which is how it serialises back. */
  single: boolean;
}

export function lightDark<T>(
  value: unknown,
  path: string,
  parse: (present: unknown, path: string) => Parsed<T>
): Parsed<LightDark<T>> {
  if (typeof value === 'string') {
    return parse(value, path).map((both) => ({ light: both, dark: both, single: true }));
  }
  if (!isJsonObject(value)) {
    return err([`'${path}' must be a string, or an object with 'light' and 'dark'.`]);
  }
  return allOf(
    unknownKeys(value, ['light', 'dark'], path),
    Result.combineWithAllErrors([
      required(value.light, `${path}.light`, parse),
      required(value.dark, `${path}.dark`, parse)
    ])
  ).map(([light, dark]) => ({ light, dark, single: false }));
}

export function optional<T>(value: unknown, parse: (present: unknown) => Parsed<T>): Parsed<T | null> {
  return value === undefined ? ok(null) : parse(value);
}

/** Present, then parsed: a field left out is named as missing rather than as the wrong type. */
export function required<T>(
  value: unknown,
  path: string,
  parse: (present: unknown, path: string) => Parsed<T>
): Parsed<T> {
  return value === undefined ? err([`'${path}' is required.`]) : parse(value, path);
}

export function trueOrFalse(value: unknown, path: string): Parsed<boolean> {
  return typeof value === 'boolean' ? ok(value) : err([`'${path}' must be true or false.`]);
}

export function optionalBoolean(value: unknown, path: string, fallback: boolean): Parsed<boolean> {
  return value === undefined ? ok(fallback) : trueOrFalse(value, path);
}

export function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): Parsed<T> {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return ok(value as T);
  }
  return err([`'${path}' must be one of ${quotedList(allowed, 'or')}.`]);
}

/** Each value in quotes, listed as a sentence lists them. */
export function quotedList(values: readonly string[], joiner: 'and' | 'or' = 'and'): string {
  return listedInProse(
    values.map((value) => `'${value}'`),
    joiner
  );
}

export function nonEmptyString(value: unknown, path: string): Parsed<string> {
  return typeof value === 'string' && value.trim().length > 0
    ? ok(value.trim())
    : err([`'${path}' must be a non-empty string.`]);
}

/** The names of a path the block writes relative to `src`, `\` read as `/` and a leading `./` dropped. */
export function sourcePathNames(written: string): string[] {
  const path = written.replaceAll('\\', '/');
  return (path.startsWith('./') ? path.slice('./'.length) : path).split('/');
}

/** Whether a name of such a path keeps it where it is written: not blank, `.` or `..`. */
export function isPlainName(name: string): boolean {
  return name.trim().length > 0 && name !== '.' && name !== '..';
}

// The same addresses as `httpsAddress` in the schema, so an editor and a build give one verdict on a missing host.
// No backslash in the host: an address parser reads one as a slash, and takes what follows it for the host.
const HTTPS_ADDRESS = /^https:\/\/[^\s/\\?#]+(?:[/?#]\S*)?$/i;

// https, since what it names is fetched and run; parsed, so it holds no space or quote wherever it is written out.
export function httpsAddress(value: unknown, path: string, example: string): Parsed<UrlPath> {
  const url = typeof value === 'string' && HTTPS_ADDRESS.test(value) ? URL.parse(value) : null;
  return url === null
    ? err([
        `'${path}' must be an address starting with 'https://' and a host, with no spaces, for example '${example}'.`
      ])
    : ok(new UrlPath(url.href));
}
