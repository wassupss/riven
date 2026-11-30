import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Alert, alertVariants } from './alert'

describe('Alert', () => {
  it('tints a warning and an error with their own token, and leaves the default neutral', () => {
    expect(alertVariants({ variant: 'warning' })).toContain('var(--warning)')
    expect(alertVariants({ variant: 'destructive' })).toContain('var(--danger)')
    const neutral = alertVariants({ variant: 'default' })
    expect(neutral).not.toContain('var(--warning)')
    expect(neutral).not.toContain('var(--danger)')
  })

  it('announces only a destructive alert', () => {
    expect(renderToStaticMarkup(<Alert variant="destructive">x</Alert>)).toContain('role="alert"')
    expect(renderToStaticMarkup(<Alert variant="warning">x</Alert>)).not.toContain('role=')
    expect(renderToStaticMarkup(<Alert>x</Alert>)).not.toContain('role=')
  })
})
