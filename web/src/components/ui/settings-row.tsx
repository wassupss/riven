import { useId, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The one row shape for every settings screen: title and an optional description
// on the left, the control on the right, a hairline between rows (none after the
// last). Colours, spacing and type come from riven's tokens only. Each row is a
// named group (the title is its name, the description its description), so a
// screen reader announces every control with what it sets.

const TITLE_CLS = 'block min-w-0 break-words text-[length:var(--text-sm)] text-[var(--fg)]'
const DESC_CLS = 'block min-w-0 text-[length:var(--text-xs)] leading-[1.35] text-[var(--fg-dim)]'
const CONTROL_CLS =
  'flex flex-none items-center gap-1.5 [&_input[type=color]]:h-6 [&_input[type=color]]:w-9 [&_input[type=color]]:cursor-pointer [&_input[type=color]]:rounded-[var(--radius-xs)] [&_input[type=color]]:border [&_input[type=color]]:border-[var(--edge)] [&_input[type=color]]:bg-transparent [&_input[type=color]]:p-0'

export interface SettingsRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** The row's name. It labels the group of controls on the right. Omit it for a
   *  row whose description is its only text (the description then reads as the title). */
  title?: ReactNode
  /** Secondary text under the title. Pass a fragment for several lines. */
  desc?: ReactNode
  /** The control(s) on the right. */
  children?: ReactNode
  /** Extra content under the description, outside it (not part of the description). */
  details?: ReactNode
  /** A visual before the info column (for example a profile thumbnail). */
  leading?: ReactNode
  /** Makes the title a <label> for this control's id, when one input owns the row. */
  htmlFor?: string
}

export function SettingsRow({
  title,
  desc,
  details,
  leading,
  children,
  htmlFor,
  className,
  ...rest
}: SettingsRowProps): JSX.Element {
  const id = useId()
  const titleId = `${id}-title`
  const descId = `${id}-desc`
  const hasDesc = desc !== undefined && desc !== null && desc !== false && desc !== ''
  const hasTitle = title !== undefined && title !== null && title !== false && title !== ''
  const hasInfo = hasTitle || hasDesc || (details !== undefined && details !== null && details !== false)
  const titleNode = !hasTitle ? null : htmlFor ? (
    <label id={titleId} htmlFor={htmlFor} className={TITLE_CLS}>
      {title}
    </label>
  ) : (
    <span id={titleId} className={TITLE_CLS}>
      {title}
    </span>
  )
  return (
    <div
      role={hasTitle ? 'group' : undefined}
      aria-labelledby={hasTitle ? titleId : undefined}
      aria-describedby={hasTitle && hasDesc ? descId : undefined}
      className={cn(
        'flex items-center justify-between gap-4 border-b border-[var(--hairline)] py-[9px] last:border-b-0',
        className
      )}
      {...rest}
    >
      {leading}
      {hasInfo && (
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {titleNode}
          {hasDesc && (
            <span id={descId} className={DESC_CLS}>
              {desc}
            </span>
          )}
          {details}
        </div>
      )}
      <div className={CONTROL_CLS}>{children}</div>
    </div>
  )
}

// A free-standing description (for example under a section heading).
export function SettingsDesc({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn(DESC_CLS, className)} {...rest} />
}

// A short note under a row or a list: muted text, not a control.
export function SettingsNote({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      className={cn(
        'pt-0.5 pb-2 text-[length:var(--text-xs)] leading-[1.5] text-[var(--fg-dim)]',
        className
      )}
      {...rest}
    />
  )
}
