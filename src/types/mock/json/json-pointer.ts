/** RFC 6901, `~` before `/`: a key holding either then names itself rather than a deeper location. */
export function pointerSegment(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}
