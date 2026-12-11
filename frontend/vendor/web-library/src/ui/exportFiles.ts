/** One request of a {@link postmanCollection}. */
export interface PostmanRequestItem {
  /** The name in the Postman sidebar. */
  name: string
  method: string
  /** The full URL, with its query. */
  url: string
  headers?: { name: string; value: string }[]
  /** A raw body. */
  body?: string | null
  /** Markdown text that Postman shows with the request. */
  description?: string
  /** A folder name; requests with the same folder are grouped. */
  folder?: string
}

/** The arguments of {@link postmanCollection}. */
export interface PostmanCollectionArgs {
  name: string
  description?: string
  items: PostmanRequestItem[]
}

function postmanUrl(raw: string) {
  try {
    const u = new URL(raw)
    const query = [...u.searchParams.entries()].map(([key, value]) => ({ key, value }))
    return {
      raw,
      protocol: u.protocol.replace(/:$/, ''),
      host: u.hostname.split('.'),
      ...(u.port ? { port: u.port } : {}),
      path: u.pathname.split('/').filter(Boolean),
      ...(query.length ? { query } : {}),
    }
  } catch {
    return { raw }
  }
}

function postmanItem(r: PostmanRequestItem) {
  const type = r.headers?.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? ''
  return {
    name: r.name,
    request: {
      method: r.method.toUpperCase(),
      header: (r.headers ?? []).map((h) => ({ key: h.name, value: h.value })),
      url: postmanUrl(r.url),
      ...(r.body ? { body: { mode: 'raw', raw: r.body, ...(type.includes('json') ? { options: { raw: { language: 'json' } } } : {}) } } : {}),
      ...(r.description ? { description: r.description } : {}),
    },
  }
}

/**
 * A Postman collection (format v2.1.0) as an object; write it with `JSON.stringify` and import
 * the file in Postman. Requests with a `folder` go into folders of that name, in first-seen order.
 */
export function postmanCollection({ name, description, items }: PostmanCollectionArgs) {
  const top: unknown[] = []
  const folders = new Map<string, unknown[]>()
  for (const r of items) {
    if (!r.folder) { top.push(postmanItem(r)); continue }
    let f = folders.get(r.folder)
    if (!f) { f = []; folders.set(r.folder, f); top.push({ name: r.folder, item: f }) }
    f.push(postmanItem(r))
  }
  return {
    info: {
      name,
      ...(description ? { description } : {}),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: top,
  }
}

/** Saves text as a file in the browser (a temporary object URL and a link click). */
export function downloadText(fileName: string, text: string, type = 'text/plain;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Text with the five HTML special characters escaped, for HTML that an app writes as a string. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
