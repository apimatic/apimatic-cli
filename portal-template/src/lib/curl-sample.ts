import type { CodeUsageGenerator } from 'fumadocs-openapi/requests/generators';
import { curl } from 'fumadocs-openapi/requests/generators/curl';

const JSON_MEDIA_TYPE = /[/+]json\b/i;

/** Fumadocs' cURL sample, but an example given as JSON text is sent as written: Fumadocs quotes it as one string. */
export const curlSample: CodeUsageGenerator = {
  ...curl,
  generate: (data, context) => {
    const sample = curl.generate(data, context);
    const { body, bodyMediaType = '' } = data;
    return typeof body === 'string' && JSON_MEDIA_TYPE.test(bodyMediaType) && isObjectText(body)
      ? sample.replace(inShellQuotes(JSON.stringify(body)), () => inShellQuotes(body))
      : sample;
  }
};

/** Whether `text` is the JSON of an object or an array. `Rex` is not, and `12` may be meant as a string. */
function isObjectText(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

/** `text` between single quotes, as Fumadocs writes it. */
const inShellQuotes = (text: string): string => text.replaceAll("'", `'\\''`);
