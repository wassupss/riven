import { createContext, useContext, useEffect, useRef, type ComponentProps, type HTMLAttributes, type MouseEvent as ReactMouseEvent } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from '@/lib/utils'

// shadcn/ui dialog (Radix), in riven's tokens. Radix supplies the portal, the
// focus trap, aria and focus return. Dismissal is done here instead of by Radix:
// Radix listens on the main window's document, so an Escape pressed in a
// popped-out panel's window would never reach it. The Escape listener sits on
// the window that owns the content, and the overlay closes on its own mousedown.

type Close = (open: boolean) => void
const noop: Close = () => {}
const DialogCtx = createContext<Close>(noop)

// Pure decisions, kept apart from the DOM so they can be tested without one.
export function dismissOnEscape(key: string, dismissible: boolean, close: () => void): boolean {
  if (key !== 'Escape' || !dismissible) return false
  close()
  return true
}

export function dismissOnOverlay(dismissible: boolean, close: () => void): boolean {
  if (!dismissible) return false
  close()
  return true
}

export function Dialog({
  open,
  onOpenChange,
  ...props
}: ComponentProps<typeof DialogPrimitive.Root>): JSX.Element {
  return (
    <DialogCtx.Provider value={onOpenChange ?? noop}>
      <DialogPrimitive.Root data-slot="dialog" open={open} onOpenChange={onOpenChange} {...props} />
    </DialogCtx.Provider>
  )
}

export function DialogTrigger(props: ComponentProps<typeof DialogPrimitive.Trigger>): JSX.Element {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

export function DialogClose(props: ComponentProps<typeof DialogPrimitive.Close>): JSX.Element {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

interface DialogContentProps extends HTMLAttributes<HTMLDivElement> {
  // The document to portal into (a popped-out panel's body). Default: this window.
  container?: HTMLElement | null
  // false: Escape and an overlay click do nothing (a save or export is running).
  dismissible?: boolean
  // Stop React clicks and context menus at the portal from bubbling into a parent
  // (a tab that renames on double-click).
  isolate?: boolean
}

export function DialogContent({
  className,
  children,
  container,
  dismissible = true,
  isolate = false,
  ...rest
}: DialogContentProps): JSX.Element {
  const close = useContext(DialogCtx)
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    const win = (container?.ownerDocument ?? document).defaultView
    if (!win) return
    const onKey = (e: KeyboardEvent): void => {
      // Escape with a dropdown open closes the dropdown only.
      if (win.document.querySelector('[data-radix-select-viewport]')) return
      dismissOnEscape(e.key, dismissible, () => closeRef.current(false))
    }
    win.addEventListener('keydown', onKey)
    return () => win.removeEventListener('keydown', onKey)
  }, [container, dismissible])

  // A dropdown (Radix Select) open at the moment of the press: that press closes
  // the dropdown, not the dialog. Recorded in the capture phase, before Radix's
  // own pointerdown handler closes the dropdown.
  const dropdownWasOpen = useRef(false)
  useEffect(() => {
    const doc = container?.ownerDocument ?? document
    const onDown = (): void => {
      dropdownWasOpen.current = doc.querySelector('[data-radix-select-viewport]') !== null
    }
    doc.addEventListener('pointerdown', onDown, true)
    return () => doc.removeEventListener('pointerdown', onDown, true)
  }, [container])

  const onOverlayMouseDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return
    if (dropdownWasOpen.current) {
      dropdownWasOpen.current = false
      return
    }
    dismissOnOverlay(dismissible, () => closeRef.current(false))
  }
  const stop = isolate
    ? {
        onClick: (e: ReactMouseEvent) => e.stopPropagation(),
        onDoubleClick: (e: ReactMouseEvent) => e.stopPropagation(),
        onContextMenu: (e: ReactMouseEvent) => e.stopPropagation()
      }
    : {}

  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className="fixed inset-0 z-[var(--z-modal)] bg-[var(--scrim)] animate-[overlay-in_var(--dur-fast)_ease-out]"
        onMouseDown={onOverlayMouseDown}
        {...stop}
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        aria-describedby={undefined}
        // Radix's own dismissal is off; dismissOnEscape / dismissOnOverlay do it.
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className={cn(
          'fixed top-1/2 left-1/2 z-[var(--z-modal)] flex max-h-[80vh] w-[560px] max-w-[90vw] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius-xl)] border border-[var(--edge)] bg-[var(--bg-2)] text-[var(--fg)] shadow-[var(--elevation-float)] animate-[pop-in_var(--dur-med)_var(--ease-out-expo)] focus:outline-none',
          className
        )}
        {...stop}
        {...rest}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        'flex items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-[13px]',
        className
      )}
      {...rest}
    />
  )
}

export function DialogTitle({
  className,
  ...rest
}: ComponentProps<typeof DialogPrimitive.Title>): JSX.Element {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'min-w-0 text-[length:var(--text-md)] font-semibold tracking-[-0.01em] text-[var(--fg)]',
        className
      )}
      {...rest}
    />
  )
}

export function DialogDescription({
  className,
  ...rest
}: ComponentProps<typeof DialogPrimitive.Description>): JSX.Element {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-[length:var(--text-xs)] text-[var(--fg-dim)]', className)}
      {...rest}
    />
  )
}

export function DialogFooter({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--hairline)] px-4 py-2.5', className)}
      {...rest}
    />
  )
}
