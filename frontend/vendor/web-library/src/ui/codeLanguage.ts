/**
 * Turns source text into highlighted HTML for `language` (a highlight.js name or alias), or returns
 * undefined to leave it plain. The library ships no highlighter: an app that has one (highlight.js)
 * passes this to CodeBlock's users — FileViewer and ChatThread — and loads styles/highlight.css.
 * The returned HTML must be escaped, as highlight.js output is.
 */
export type Highlighter = (code: string, language: string) => string | undefined

const BY_EXTENSION: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonl: 'json', geojson: 'json', ipynb: 'json', webmanifest: 'json',
  py: 'python', pyw: 'python', pyi: 'python', rb: 'ruby', php: 'php', pl: 'perl', pm: 'perl',
  lua: 'lua', r: 'r', jl: 'julia', nim: 'nim',
  sh: 'bash', bash: 'bash', zsh: 'bash', env: 'bash', ps1: 'powershell', psm1: 'powershell', bat: 'dos', cmd: 'dos',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', mm: 'objectivec',
  cs: 'csharp', csx: 'csharp', vb: 'vbnet', fs: 'fsharp', fsx: 'fsharp',
  java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', groovy: 'groovy', gradle: 'groovy', swift: 'swift', dart: 'dart',
  go: 'go', rs: 'rust', hs: 'haskell', ex: 'elixir', exs: 'elixir', erl: 'erlang', clj: 'clojure', ml: 'ocaml',
  sql: 'sql', graphql: 'graphql', gql: 'graphql', proto: 'protobuf',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', xsl: 'xml', xaml: 'xml', csproj: 'xml', vue: 'xml', svelte: 'xml',
  css: 'css', scss: 'scss', less: 'less',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'properties',
  md: 'markdown', markdown: 'markdown', tex: 'latex', bib: 'latex',
  diff: 'diff', patch: 'diff', asm: 'x86asm', cmake: 'cmake', mk: 'makefile', dockerfile: 'dockerfile',
}

const BY_FILENAME: Record<string, string> = {
  dockerfile: 'dockerfile', makefile: 'makefile', gnumakefile: 'makefile', 'cmakelists.txt': 'cmake',
  'nginx.conf': 'nginx', gemfile: 'ruby', rakefile: 'ruby', vagrantfile: 'ruby', '.bashrc': 'bash', '.zshrc': 'bash',
}

/** The highlight.js language for a file name (by its name, then its extension), or undefined. */
export function codeLanguage(name: string): string | undefined {
  const file = (name.split('/').pop() ?? '').toLowerCase()
  if (BY_FILENAME[file]) return BY_FILENAME[file]
  const dot = file.lastIndexOf('.')
  return dot >= 0 ? BY_EXTENSION[file.slice(dot + 1)] : undefined
}
