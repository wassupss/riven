import { describe, expect, it } from 'vitest'
import { envFilesIn } from './envFiles'

describe('envFilesIn', () => {
  it('lists only existing env files at the root, in a fixed order', () => {
    const got = envFilesIn([
      { name: 'src', path: '/w/src', isDirectory: true },
      { name: '.env.local', path: '/w/.env.local', isDirectory: false },
      { name: '.env', path: '/w/.env', isDirectory: false },
      { name: '.env', path: '/w/.env/dir', isDirectory: true }
    ])
    expect(got).toEqual([
      { name: '.env', path: '/w/.env' },
      { name: '.env.local', path: '/w/.env.local' }
    ])
  })

  it('is empty when the root has none', () => {
    expect(envFilesIn([{ name: 'README.md', path: '/w/README.md', isDirectory: false }])).toEqual([])
  })
})
