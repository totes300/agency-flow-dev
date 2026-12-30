"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"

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
  Pick<React.ComponentProps<typeof DialogContent>, "onOpenAutoFocus" | "onCloseAutoFocus"> & { size?: FormModalSize }

function FormModal({ size = "xl", onOpenAutoFocus, onCloseAutoFocus, children, ...props }: FormModalProps) {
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
  FormModalHeader,
  FormModalTitle,
  FormModalDescription,
  FormModalBody,
  FormModalFooter,
}
