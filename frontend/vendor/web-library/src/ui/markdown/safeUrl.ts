/**
 * The link-destination safety test the markdown editor paints with.
 *
 * This is a direct port of `MarkdownRenderer.IsSafeUrl` in
 * `/web/library-dotnet/src/Web.Library.Markdown/MarkdownRenderer.cs`. The server
 * rewrites an unsafe destination to `#` before it makes HTML. The editor must
 * agree with the server: if the editor paints a `javascript:` link that the
 * published page does not have, the writer sees something that is not true.
 *
 * Keep the two together. A change here needs the same change there.
 */

/**
 * The characters the port drops before it reads the scheme.
 *
 * These are the two sets the .NET code drops, written as code points:
 * - `char.IsControl` (Unicode Cc): U+0000 to U+001F and U+007F to U+009F;
 * - `char.IsWhiteSpace`: U+0009 to U+000D, U+0020, U+0085, U+00A0, U+1680,
 *   U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F and U+3000.
 *
 * A browser reads a scheme the same way, so `java&#9;script:` is `javascript:`.
 * Note that the JavaScript `\s` class is NOT the same set: it also holds
 * U+FEFF, which .NET keeps. The list below is the .NET set, so the two
 * languages give the same answer for the same URL.
 */
function isIgnored(code: number): boolean {
  return (
    code <= 0x20 ||
    (code >= 0x7f && code <= 0xa0) ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  )
}

/** The schemes a painted link may use. Everything else is unsafe. */
const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto', 'tel'])

/**
 * Is this link destination safe to paint as a link?
 *
 * True for a relative URL, and for an `http`, `https`, `mailto` or `tel` one.
 * An empty or all-whitespace destination is true, as in the .NET port: there is
 * nothing there to be unsafe.
 *
 * @param url The destination as the writer typed it, before any decoding.
 * @returns True when the destination may be painted as a link.
 */
export function isSafeUrl(url: string | null | undefined): boolean {
  if (url === null || url === undefined) return true

  let cleaned = ''
  for (let i = 0; i < url.length; i++) {
    if (isIgnored(url.charCodeAt(i))) continue
    cleaned += url[i]
  }
  if (cleaned.length === 0) return true

  const colon = cleaned.indexOf(':')
  if (colon < 0) return true
  // A `/`, `?` or `#` before the colon means the colon sits in the path, not in
  // a scheme: `a/b:c` is a relative URL.
  const pathStart = firstIndexOfAny(cleaned, '/', '?', '#')
  if (pathStart >= 0 && pathStart < colon) return true
  return SAFE_SCHEMES.has(cleaned.slice(0, colon).toLowerCase())
}

/** The first position of any of the given characters, or -1. */
function firstIndexOfAny(text: string, ...chars: string[]): number {
  let found = -1
  for (const ch of chars) {
    const at = text.indexOf(ch)
    if (at >= 0 && (found < 0 || at < found)) found = at
  }
  return found
}
