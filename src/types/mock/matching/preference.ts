import { equalsIgnoringAsciiCase } from '../text/ascii.js';
import { wholeNumber } from '../text/whole-number.js';

/** `code=` is the Prism and Scalar convention for declared errors; `operation=` tells apart two operations a merged spec puts on one method and path. */
export interface Preference {
  readonly code?: number;
  readonly example?: string;
  readonly operation?: string;
}

/** The first token of each kind counts, even when it asks for nothing (`code=abc`); tokens are read as RFC 7240 section 2 spells them. */
export function parsePreference(preferValues: readonly string[]): Preference {
  const pairs = preferValues
    .flatMap((value) => value.split(',').flatMap((part) => part.split(';')))
    .filter((token) => token.includes('='))
    .map((token) => [token.slice(0, token.indexOf('=')).trim(), unquoted(token.slice(token.indexOf('=') + 1).trim())]);
  const first = (name: string) => pairs.find(([key]) => equalsIgnoringAsciiCase(key, name))?.[1];
  const code = wholeNumber(first('code') ?? '');
  const example = first('example') ?? '';
  const operation = first('operation') ?? '';
  return {
    ...(code === undefined ? {} : { code }),
    ...(example.length === 0 ? {} : { example }),
    ...(operation.length === 0 ? {} : { operation })
  };
}

const unquoted = (value: string): string =>
  value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
