import { bundledLanguagesInfo, type BundledLanguage } from 'shiki/langs'

// This index contains import functions only. Keep Monaco's IDs where its
// built-in language configuration or our LSP client depends on them.
export const grammars = new Map<string, (typeof bundledLanguagesInfo)[number]>()
const extensions = new Map<string, string>()
const filenames = new Map<string, string>()
for (const grammar of bundledLanguagesInfo) {
  const id = grammar.id === 'shellscript' ? 'shell' : grammar.id === 'docker' ? 'dockerfile' : grammar.id
  grammars.set(id, grammar)
  for (const ext of [grammar.id, ...(grammar.aliases ?? [])]) {
    if (ext !== 'potx' && ext !== 'ps') extensions.set(ext, id)
  }
}

// Shiki aliases are code-fence names. Add real-world extensions and resolve
// ambiguous ones before falling back to Monaco's built-in associations.
const extra: Partial<Record<BundledLanguage, string>> = {
  'actionscript-3': 'as',
  ada: 'adb ads', apache: 'htaccess', apex: 'cls trigger', applescript: 'scpt',
  asm: 's inc', awk: 'gawk', ballerina: 'bal', bat: 'cmd', beancount: 'bean',
  bibtex: 'bib', bsl: 'os', clarity: 'clar',
  clojure: 'cljs cljc edn', cobol: 'cob cbl cpy',
  'common-lisp': 'cl lsp asd', cpp: 'cc cp cxx h hh hpp hxx ipp tpp inl cu cuh',
  crystal: 'cr', csharp: 'csx', d: 'di', diff: 'patch', 'dream-maker': 'dm',
  elixir: 'ex exs', 'emacs-lisp': 'el', erlang: 'hrl escript', fennel: 'fnl',
  fsharp: 'fsi fsx', gdshader: 'gdshaderinc',
  gherkin: 'feature', glsl: 'vert frag geom tesc tese comp', gn: 'gni',
  gnuplot: 'gp plt', graphql: 'graphqls', groovy: 'gradle gvy',
  haskell: 'lhs', haxe: 'hx', hlsl: 'fx fxh hlsli', html: 'htm xhtml',
  http: 'rest', ini: 'conf cfg prefs gitconfig editorconfig',
  javascript: 'es es6 jsm', jinja: 'jinja2 j2', jison: 'jisonlex',
  json: 'webmanifest ipynb geojson map gltf tfstate', jsonl: 'ndjson', jsonnet: 'libsonnet',
  latex: 'ltx sty', llvm: 'll', make: 'mk mak', markdown: 'mdown mkdown mkd',
  mojo: '🔥', 'objective-c': 'm', 'objective-cpp': 'mm',
  ocaml: 'ml mli mll mly', pascal: 'pas', perl: 'pl pm t pod', php: 'phtml php3 php4 php5 phps',
  plsql: 'pls pkb pks', postcss: 'pcss', powershell: 'psm1 psd1', prolog: 'pro',
  puppet: 'pp', purescript: 'purs', python: 'pyi pyw pyx pxd pxi', racket: 'rkt rktd',
  raku: 'rakumod p6', razor: 'cshtml', rosmsg: 'msg srv', ruby: 'rake gemspec ru rbw',
  scala: 'sc sbt', scheme: 'scm ss sld', shaderlab: 'shader', shell: 'ksh bashrc zshrc zshenv zprofile profile',
  smalltalk: 'st', solidity: 'sol', sparql: 'rq', sql: 'ddl dml', stata: 'do ado',
  'system-verilog': 'sv svh', systemd: 'service socket timer mount target path automount',
  tcl: 'tk', terraform: 'tf tfvars', turtle: 'ttl', vala: 'vapi', vb: 'vbs bas',
  verilog: 'vh', vhdl: 'vhd', wasm: 'wat wast', wolfram: 'wl wls',
  xml: 'svg xsd xaml plist pom csproj fsproj vbproj props targets rss atom',
  xsl: 'xslt', yaml: 'yaml yml', zig: 'zon'
}
for (const [id, list] of Object.entries(extra)) {
  for (const ext of list.split(' ')) extensions.set(ext, id)
}

const names: Partial<Record<BundledLanguage, string>> = {
  apache: '.htaccess httpd.conf apache2.conf',
  cmake: 'cmakelists.txt', codeowners: 'codeowners', dockerfile: 'dockerfile containerfile',
  'git-commit': 'commit_editmsg merge_msg tag_editmsg', 'git-rebase': 'git-rebase-todo',
  groovy: 'jenkinsfile', ini: '.gitconfig .gitmodules .editorconfig .npmrc .yarnrc .pypirc',
  json: '.babelrc .prettierrc.json .eslintrc.json composer.lock package-lock.json',
  jsonc: '.eslintrc',
  just: 'justfile .justfile', make: 'makefile gnumakefile bsdmakefile',
  nginx: 'nginx.conf', python: 'sconstruct sconscript wscript',
  qmldir: 'qmldir', ruby: 'gemfile rakefile podfile fastfile brewfile guardfile vagrantfile',
  shell: '.bash_profile .bash_logout .zlogin .zlogout', 'ssh-config': 'ssh_config sshd_config',
  toml: 'cargo.lock poetry.lock pipfile uv.lock', viml: '.vimrc .gvimrc',
  yaml: '.clang-format .clang-tidy .prettierrc .yamllint pnpm-lock.yaml'
}
for (const [id, list] of Object.entries(names)) {
  for (const name of list.split(' ')) filenames.set(name, id)
}

const compound: [RegExp, BundledLanguage][] = [
  [/^(?:dockerfile|containerfile)\.|\.(?:dockerfile|containerfile)$/, 'dockerfile'],
  [/^\.env(?:\.|$)/, 'dotenv'],
  [/^\.envrc$/, 'shell'],
  [/^\.?(?:bash|zsh)rc$/, 'shell'],
  [/^\.?(?:bash_profile|profile|zprofile|zshenv)$/, 'shell'],
  [/\.cmake\.in$/, 'cmake'],
  [/\.xml\.dist$/, 'xml'],
  [/\.blade\.php$/, 'blade'],
  [/\.html\.erb$/, 'erb'],
  [/\.env$/, 'dotenv'],
  [/\.(?:tftest|tfmock)\.hcl$/, 'terraform']
]

export function addEditorAssociations(languages: { id: string; extensions?: string[]; filenames?: string[] }[]): void {
  for (const { id, extensions: suffixes, filenames: files } of languages) {
    for (const file of files ?? []) if (!filenames.has(file.toLowerCase())) filenames.set(file.toLowerCase(), id)
    for (const suffix of suffixes ?? []) {
      const ext = suffix.slice(1).toLowerCase()
      if (!extensions.has(ext)) extensions.set(ext, id)
    }
  }
}

function interpreter(line: string): string | undefined {
  const match = /^#!\s*(?:\S*\/)?(?:env\s+(?:-S\s+)?)?([\w.-]+)/.exec(line)
  if (!match) return
  const command = match[1].replace(/[\d.]+$/, '')
  if (['node', 'nodejs', 'bun'].includes(command)) return 'javascript'
  if (command === 'deno' || command === 'ts-node') return 'typescript'
  if (command === 'pwsh') return 'powershell'
  if (command === 'dash') return 'shell'
  return extensions.get(command)
}

export function languageForPath(path: string, content = ''): string {
  const base = (path.split(/[\\/]/).pop() ?? '').toLowerCase()
  for (const [pattern, id] of compound) if (pattern.test(base)) return id
  const named = filenames.get(base)
  if (named) return named
  // V, Verilog and Coq share .v. Inspect only a bounded prefix.
  if (base.endsWith('.v')) {
    const head = content.slice(0, 4096)
    if (/^\s*(?:Require|From|Theorem|Lemma|Inductive|Proof|Definition)\b/m.test(head)) return 'coq'
    if (/^\s*(?:module\s+\w+\s*[#(;]|endmodule\b|always\s*@|`(?:timescale|include|define))/m.test(head)) return 'verilog'
  }
  const dot = base.lastIndexOf('.')
  if (dot >= 0) {
    const lang = extensions.get(base.slice(dot + 1))
    if (lang) return lang
  }
  return interpreter(content.slice(0, 256)) ?? 'plaintext'
}
