import { expect, it } from 'vitest'
import { languageForPath } from './EditorPane'

it.each([
  ['infra/main.tf', 'terraform'],
  ['terraform.tfvars', 'terraform'],
  ['env/production.auto.tfvars', 'terraform'],
  ['MODULE.TF', 'terraform'],
  ['.terraform.lock.hcl', 'hcl'],
  ['terragrunt.hcl', 'hcl'],
  ['main.tf.json', 'json'],
  ['terraform.tfvars.json', 'json'],
  ['main.tf.backup', 'plaintext']
])('uses the expected grammar for %s', (path, language) => {
  expect(languageForPath(path)).toBe(language)
})

it.each([
  ['App.svelte', 'svelte'], ['page.astro', 'astro'], ['component.vue', 'vue'],
  ['src/app.tsx', 'tsx'], ['index.mts', 'typescript'], ['config.cjs', 'javascript'],
  ['api.proto', 'proto'], ['schema.prisma', 'prisma'], ['query.gql', 'graphql'],
  ['build.gradle.kts', 'kotlin'], ['build.gradle', 'groovy'], ['module.exs', 'elixir'],
  ['view.blade.php', 'blade'], ['App.mm', 'objective-cpp'], ['lib.c', 'c'],
  ['foo.hpp', 'cpp'], ['main.cs', 'csharp'], ['main.lua', 'lua'], ['app.dart', 'dart'],
  ['Dockerfile.prod', 'dockerfile'], ['service.Dockerfile', 'dockerfile'],
  ['docker-compose.yml', 'yaml'], ['.env.local', 'dotenv'], ['.zshrc', 'shell'],
  ['Makefile', 'make'], ['CMakeLists.txt', 'cmake'], ['CODEOWNERS', 'codeowners'],
  ['.github/workflows/test.yaml', 'yaml'], ['Cargo.lock', 'toml'], ['Jenkinsfile', 'groovy'],
  ['.git/COMMIT_EDITMSG', 'git-commit'], ['nginx.conf', 'nginx'], ['.editorconfig', 'ini'],
  ['metadata.jsonl', 'jsonl'], ['windows.cmd', 'bat'], ['script.ps1', 'powershell'],
  ['tsconfig.json', 'json'], ['app.service', 'systemd'], ['deploy.sh', 'shell'],
  ['README', 'plaintext'], ['toString', 'plaintext'], ['test.constructor', 'plaintext']
])('detects %s as %s', (path, language) => {
  expect(languageForPath(path)).toBe(language)
})

it('recognizes interpreters when the filename gives no language', () => {
  expect(languageForPath('bin/deploy', '#!/usr/bin/env -S python3.12 -u\n')).toBe('python')
  expect(languageForPath('setup', '#!/bin/bash\n')).toBe('shell')
  expect(languageForPath('runner', '#!/usr/bin/env node')).toBe('javascript')
  expect(languageForPath('script.ts', '#!/usr/bin/env node')).toBe('typescript')
  expect(languageForPath('unknown', '#!/bin/unknown')).toBe('plaintext')
})

it('resolves shared .v extensions using the file header', () => {
  expect(languageForPath('main.v', 'module main\nfn main() {}')).toBe('v')
  expect(languageForPath('counter.v', 'module counter(input clk);')).toBe('verilog')
  expect(languageForPath('proof.v', 'Require Import List.')).toBe('coq')
})

it('maps every bundled grammar to its lazy importer', async () => {
  const { grammars } = await import('./languages')
  const { bundledLanguagesInfo } = await import('shiki/langs')
  expect(grammars.size).toBe(bundledLanguagesInfo.length)
  for (const grammar of bundledLanguagesInfo) {
    expect(grammars.get(languageForPath('sample.' + grammar.id))?.import).toBe(grammar.import)
  }
})
