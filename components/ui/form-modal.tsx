"use client"

import * as React from "react"

import { ArrowLeftIcon, XIcon } from "lucide-react"

import { useLastInput } from "@/lib/motion"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

type FormModalSize = "sm" | "md" | "lg" | "xl" | "2xl" | "3xl"

const sizeClasses: Record<FormModalSize, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
  "3xl": "sm:max-w-3xl",
}

type FormModalProps = React.ComponentProps<typeof Dialog> &
  Pick<React.ComponentProps<typeof DialogContent>, "onOpenAutoFocus" | "onCloseAutoFocus"> & {
    size?: FormModalSize
    /**
     * `sheet`: the grey of the page with white `FormPanel`s on it, and one
     * `FormModalView` at a time as its only child. It has one width.
     */
    surface?: "raised" | "sheet"
  }

function FormModal({ surface = "raised", ...props }: FormModalProps) {
  return surface === "sheet" ? <SheetModal {...props} /> : <RaisedModal {...props} />
}

function RaisedModal({ size = "xl", onOpenAutoFocus, onCloseAutoFocus, children, ...props }: Omit<FormModalProps, "surface">) {
  return (
    <Dialog {...props}>
      <DialogContent
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        // Cancel in the footer closes it.
        showCloseButton={false}
        // The 85vh cap lives on the outer content; its one row may shrink
        // below its content, so the inner scrolls and the footer stays put.
        className={cn("max-h-[85vh] grid-rows-[minmax(0,1fr)] gap-0 p-0", sizeClasses[size])}
      >
        <div data-slot="form-modal-inner" className="min-h-0 overflow-y-auto rounded-xl p-6 pb-0">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  )
}

type ShownView = { busy: boolean; onBack?: () => void }

const ShownViewContext = React.createContext<React.RefObject<ShownView | null> | null>(null)

/** Stays open while its view is busy. Escape goes back first, from a view that has a way back. */
function SheetModal({
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  children,
  ...props
}: Omit<FormModalProps, "surface" | "size">) {
  const shown = React.useRef<ShownView | null>(null)
  const opener = React.useRef<Element | null>(null)
  // A view that came by a key is there at once (`key-input:` in `FormModalView`). Here, because
  // a view that watched for itself would forget the key as it makes place for the next.
  useLastInput()

  return (
    <Dialog
      {...props}
      onOpenChange={(open) => {
        if (open || !shown.current?.busy) onOpenChange?.(open)
      }}
    >
      <DialogContent
        surface="sheet"
        showCloseButton={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          const view = shown.current
          if (!view?.onBack) return
          event.preventDefault()
          if (!view.busy) view.onBack()
        }}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented) return
          // The first field, not the close button above it.
          const field = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
            "[data-slot=form-modal-view-body] :is(input:not([type=file]), textarea)",
          )
          if (!field) return
          event.preventDefault()
          field.focus()
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (event.defaultPrevented || !(opener.current instanceof HTMLElement) || !opener.current.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }}
        className="max-h-[min(47.5rem,calc(100dvh-3rem))] max-w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-0 p-0 sm:max-w-140"
      >
        <ShownViewContext.Provider value={shown}>{children}</ShownViewContext.Provider>
      </DialogContent>
    </Dialog>
  )
}

type FormModalViewProps = {
  title: React.ReactNode
  /** Shows a back arrow, and Escape goes back instead of closing. */
  onBack?: () => void
  /** What Cancel does. Left out, it closes the dialog. */
  onCancel?: () => void
  onSubmit: () => void
  submitLabel: React.ReactNode
  submitDisabled?: boolean
  submitRef?: React.Ref<HTMLButtonElement>
  /** The back arrow, for a view with no field to take the focus. */
  backRef?: React.Ref<HTMLButtonElement>
  /** Saving: a spinner on the primary action, and the dialog stays open. */
  busy?: boolean
  /** What went wrong, above the footer, so it is in view wherever the body is scrolled to. */
  error?: string
  /** Quiet text on the left of the footer. */
  note?: React.ReactNode
  /** The side it slides in from when it takes the place of another view. Left out, it is just there. */
  enter?: "forward" | "back"
  children: React.ReactNode
}

/**
 * One view of a `FormModal surface="sheet"`: a form with its title, a body that
 * scrolls, Cancel and the one primary action. ⌘ Enter submits it. Two views in
 * the same place need a `key` each.
 */
function FormModalView({
  title,
  onBack,
  onCancel,
  onSubmit,
  submitLabel,
  submitDisabled = false,
  submitRef,
  backRef,
  busy = false,
  error,
  note,
  enter,
  children,
}: FormModalViewProps) {
  const shownRef = React.useContext(ShownViewContext)

  React.useLayoutEffect(() => {
    if (!shownRef) return
    const view = { busy, onBack }
    shownRef.current = view
    return () => {
      if (shownRef.current === view) shownRef.current = null
    }
  }, [shownRef, busy, onBack])

  return (
    <form
      data-slot="form-modal-view"
      className="flex min-h-0 min-w-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy && !submitDisabled) onSubmit()
      }}
      // On the way down: a radio button would swallow Enter, and ⌘ Enter with it.
      onKeyDownCapture={(event) => {
        // A key in a picker's list reaches this form through React, not through the page.
        if (event.key !== "Enter" || !event.currentTarget.contains(event.target as Node)) return
        const isSubmit = event.metaKey || event.ctrlKey
        // Held down it counts once, or it would go on to submit the next view. Lines of a note may repeat.
        const isHeld = event.repeat && !(event.target instanceof HTMLTextAreaElement)
        if (!isSubmit && !isHeld) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) event.currentTarget.requestSubmit()
      }}
    >
      <div className={cn("flex items-center gap-2 pt-3.5 pr-3.5 pb-2.5", onBack ? "pl-3.5" : "pl-4 sm:pl-6")}>
        {onBack ? (
          <Button
            ref={backRef}
            type="button"
            variant="quiet"
            size="icon-sm"
            aria-label="Back"
            disabled={busy}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
        ) : null}
        <DialogTitle className="min-w-0 flex-1 truncate text-sm leading-5">{title}</DialogTitle>
        <DialogClose asChild>
          <Button type="button" variant="quiet" size="icon-sm" aria-label="Close" disabled={busy}>
            <XIcon />
          </Button>
        </DialogClose>
      </div>
      <div
        data-slot="form-modal-view-body"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1.5 pb-6 sm:px-6"
      >
        <div
          className={cn(
            "flex flex-col gap-5",
            enter && "animate-in duration-200 ease-snap fade-in-0 key-input:animate-none motion-reduce:animate-none",
            enter === "forward" && "slide-in-from-right-3",
            enter === "back" && "slide-in-from-left-3",
          )}
        >
          {children}
        </div>
      </div>
      {error ? <FieldError className="px-4 pb-3 wrap-anywhere sm:px-6">{error}</FieldError> : null}
      <div className="flex items-center gap-2 border-t px-4 py-3.5 sm:px-6">
        <div className="mr-auto min-w-0 truncate text-ui text-muted-foreground tabular-nums">{note}</div>
        {onCancel ? (
          <Button type="button" variant="quiet" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <DialogClose asChild>
            <Button type="button" variant="quiet" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
        )}
        <Button ref={submitRef} type="submit" disabled={busy || submitDisabled}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

type FormModalHeaderProps = React.ComponentProps<typeof DialogHeader> & {
  /** Rendered before the title, e.g. the back button of a multi-step form. */
  leading?: React.ReactNode
}

function FormModalHeader({
  leading,
  className,
  children,
  ...props
}: FormModalHeaderProps) {
  if (leading) {
    return (
      <DialogHeader
        data-slot="form-modal-header"
        className={cn("mb-6 flex-row items-start gap-2", className)}
        {...props}
      >
        {leading}
        <div className="flex flex-col gap-2">{children}</div>
      </DialogHeader>
    )
  }

  return (
    <DialogHeader
      data-slot="form-modal-header"
      className={cn("mb-6", className)}
      {...props}
    >
      {children}
    </DialogHeader>
  )
}

function FormModalTitle(props: React.ComponentProps<typeof DialogTitle>) {
  return <DialogTitle data-slot="form-modal-title" {...props} />
}

function FormModalDescription({
  srOnly,
  className,
  ...props
}: React.ComponentProps<typeof DialogDescription> & { srOnly?: boolean }) {
  return (
    <DialogDescription
      data-slot="form-modal-description"
      className={cn(srOnly && "sr-only", className)}
      {...props}
    />
  )
}

function FormModalBody({
  className,
  ...props
}: React.ComponentProps<typeof FieldGroup>) {
  return (
    <FieldGroup
      data-slot="form-modal-body"
      className={cn("gap-6", className)}
      {...props}
    />
  )
}

/** Cancel, then the one primary action, always in view at the bottom right. */
function FormModalFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="form-modal-footer"
      className={cn(
        "sticky bottom-0 z-10 -mx-6 mt-6 flex items-center justify-end gap-2 border-t bg-background px-6 py-4",
        className,
      )}
      {...props}
    />
  )
}

export {
  FormModal,
  FormModalView,
  FormModalHeader,
  FormModalTitle,
  FormModalDescription,
  FormModalBody,
  FormModalFooter,
}
