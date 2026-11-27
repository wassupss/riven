import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle
} from './confirmation'

// The approval card: a warning alert with a title row that says it waits for
// the person, the request body, and the actions pushed to the right edge.
describe('Confirmation', () => {
  const html = renderToStaticMarkup(
    <Confirmation>
      <ConfirmationTitle state="requested" stateLabel="Needs approval">
        Allow Bash?
      </ConfirmationTitle>
      <ConfirmationRequest>ls -la</ConfirmationRequest>
      <ConfirmationActions>
        <ConfirmationAction variant="primary">Allow</ConfirmationAction>
        <ConfirmationAction>Deny</ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  )

  it('is a warning alert, not an announced one', () => {
    expect(html).toContain('var(--warning)')
    expect(html).not.toContain('role="alert"')
  })

  it('states the approval state beside the question', () => {
    expect(html).toContain('data-state="requested"')
    expect(html).toContain('Needs approval')
    expect(html).toContain('Allow Bash?')
  })

  it('keeps the actions on the right and in order', () => {
    expect(html).toMatch(/justify-end/)
    expect(html.indexOf('>Allow<')).toBeLessThan(html.indexOf('>Deny<'))
  })

  it('draws the primary action in the primary fill', () => {
    expect(html).toContain('var(--primary)')
  })
})
