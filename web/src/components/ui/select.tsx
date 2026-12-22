import { Children, Fragment, isValidElement, useMemo, type ReactElement, type ReactNode } from 'react'
import { Select as SelectPrimitive } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

// riven's one dropdown. A Radix Select, so the list is ours: tokens, the accent
// focus ring, keyboard and type-ahead from Radix, and no native <select> popup.
//
// Call sites keep the <option> / <optgroup> children they always had, or pass
// `options`. onChange still receives an event-shaped `{ target: { value } }`, so
// `(e) => set(e.target.value)` reads the same as before.

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean }
export type SelectGroup = { label: string; options: SelectOption[] }
export type SelectEntry = SelectOption | SelectGroup
export type SelectChange = { target: { value: string } }

// Radix forbids an empty item value, so '' travels as a sentinel inside.
const NONE = '__riven_none__'
const toItem = (v: string): string => (v === '' ? NONE : v)
const fromItem = (v: string): string => (v === NONE ? '' : v)

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return ''
}

type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean; label?: string }

function optionsIn(children: ReactNode): SelectOption[] {
  const out: SelectEntry[] = []
  collect(children, out)
  return out.filter((e): e is SelectOption => !('options' in e))
}

// Reads <option>, <optgroup> and fragments out of the children, so call sites
// that wrote native markup keep working. Anything else is ignored.
function collect(children: ReactNode, out: SelectEntry[]): void {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return
    const el = child as ReactElement<OptionProps>
    if (el.type === Fragment) {
      collect(el.props.children, out)
    } else if (el.type === 'optgroup') {
      out.push({ label: el.props.label ?? '', options: optionsIn(el.props.children) })
    } else if (el.type === 'option') {
      const text = textOf(el.props.children)
      out.push({
        value: el.props.value !== undefined ? String(el.props.value) : text,
        label: el.props.children,
        disabled: el.props.disabled
      })
    }
  })
}

export type SelectProps = {
  selectedLabel?: ReactNode
  value?: string | number
  onChange?: (e: SelectChange) => void
  /** Items as data. Use this instead of children when the list is built in code. */
  options?: SelectEntry[]
  /** <option> and <optgroup> children, as native markup. */
  children?: ReactNode
  placeholder?: string
  className?: string
  disabled?: boolean
  id?: string
  title?: string
  'aria-label'?: string
}

const TRIGGER =
  'ui-select relative box-border inline-flex h-[var(--ctl-h)] max-w-full min-w-0 cursor-pointer items-center justify-between gap-2 appearance-none rounded-[var(--radius-sm)] border border-[var(--edge)] bg-[var(--bg-2)] py-0 pr-[26px] pl-2.5 text-left font-[inherit] text-[length:var(--text-sm)] whitespace-nowrap text-[var(--fg)] transition-[border-color,box-shadow,background] duration-[var(--dur-fast)] ease-[ease] focus:border-[var(--accent-border)] focus:shadow-[0_0_0_3px_var(--accent-muted)] focus:outline-none disabled:cursor-default disabled:opacity-50 data-[placeholder]:text-[var(--fg-dim)] [&>span:first-child]:block [&>span:first-child]:min-w-0 [&>span:first-child]:truncate'

const CONTENT =
  'z-[var(--z-menu)] max-h-[min(340px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(360px,90vw)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--edge)] bg-[var(--bg-2)] text-[var(--fg)] shadow-[var(--elevation-float)]'

const ITEM =
  'relative flex w-full cursor-pointer items-center rounded-[var(--radius-sm)] py-1.5 pr-7 pl-2.5 text-[length:var(--text-sm)] text-[var(--fg)] outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-[var(--hover)]'

const GROUP_LABEL =
  'px-2.5 pt-1.5 pb-1 text-[length:var(--text-2xs)] text-[var(--fg-dim)]'

export function Select({
  value,
  onChange,
  selectedLabel,
  options,
  children,
  placeholder,
  className,
  disabled,
  id,
  title,
  'aria-label': ariaLabel
}: SelectProps): JSX.Element {
  const entries = useMemo(() => {
    const out: SelectEntry[] = [...(options ?? [])]
    collect(children, out)
    return out
  }, [options, children])

  const current = value === undefined || value === null ? '' : String(value)
  const selected = entries
    .flatMap((e) => ('options' in e ? e.options : [e]))
    .find((o) => o.value === current)

  const renderItem = (o: SelectOption): JSX.Element => (
    <SelectPrimitive.Item key={o.value} value={toItem(o.value)} disabled={o.disabled} className={ITEM}>
      <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2 flex items-center">
        <Check size={12} />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )

  return (
    <SelectPrimitive.Root
      value={toItem(current)}
      onValueChange={(v) => onChange?.({ target: { value: fromItem(v) } })}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        title={title}
        aria-label={ariaLabel}
        className={cn(TRIGGER, className)}
      >
        <SelectPrimitive.Value>
          {selected ? (
            <span className="truncate">{selectedLabel ?? selected.label}</span>
          ) : current ? (
            <span className="truncate">{current}</span>
          ) : placeholder ? (
            <span className="truncate text-[var(--fg-dim)]">{placeholder}</span>
          ) : null}
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon asChild>
          <ChevronDown size={12} className="pointer-events-none absolute right-2 text-[var(--fg-dim)]" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4} className={CONTENT}>
          <SelectPrimitive.Viewport className="p-1">
            {entries.map((e, i) =>
              'options' in e ? (
                <SelectPrimitive.Group key={`g${i}`}>
                  <SelectPrimitive.Label className={GROUP_LABEL}>{e.label}</SelectPrimitive.Label>
                  {e.options.map(renderItem)}
                </SelectPrimitive.Group>
              ) : (
                renderItem(e)
              )
            )}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
