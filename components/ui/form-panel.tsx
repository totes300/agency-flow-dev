"use client"

import * as React from "react"
import { ChevronDownIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"

/**
 * The white panels of a `FormModal surface="sheet"`, and what stands in them:
 *
 * - `FormSection`: a title above one or more panels, a line of help under them
 * - `FormPanel`: the panel
 * - `FormPanelRow`: a label and its control on one line
 * - `FormPanelButton`: a value in a row that opens something
 */

function FormSection({
  title,
  titleId,
  description,
  action,
  hint,
  children,
}: {
  title?: React.ReactNode
  /** For the `aria-labelledby` of what the section holds. */
  titleId?: string
  /** A few words beside the title. Left out on phones. */
  description?: React.ReactNode
  /** On the right of the title: a `Button variant="link" size="inline"`. */
  action?: React.ReactNode
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section data-slot="form-section" className="flex flex-col gap-2">
      {title ? (
        <div className="flex items-baseline gap-2 px-3 sm:px-4">
          <h3 id={titleId} className="text-sm font-semibold">
            {title}
          </h3>
          {description ? <p className="truncate text-ui text-muted-foreground max-sm:hidden">{description}</p> : null}
          {action ? <div className="ml-auto shrink-0 text-ui">{action}</div> : null}
        </div>
      ) : null}
      {children}
      {hint ? <p className="px-3 text-xs text-muted-foreground sm:px-4">{hint}</p> : null}
    </section>
  )
}

function FormPanel({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="form-panel" className={cn("surface-float rounded-xl", className)} {...props} />
}

function FormPanelRow({
  label,
  labelId,
  htmlFor,
  wide = false,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  /** Left out: the row lays out its children itself. */
  label?: React.ReactNode
  /** For a control that is named with `aria-labelledby`, as `FormPanelButton` is. */
  labelId?: string
  /** The field the label belongs to. */
  htmlFor?: string
  /** A sentence with a switch at the end of the row, instead of a column of labels. */
  wide?: boolean
}) {
  const labelClass = cn(
    "block text-sm leading-5 font-normal",
    wide ? "min-w-0 flex-1" : "w-21 shrink-0 text-muted-foreground sm:w-29",
  )
  return (
    <div
      data-slot="form-panel-row"
      className={cn(
        "relative flex min-h-12 items-center gap-2 pr-2 pl-3 before:absolute before:inset-x-3 before:top-0 before:h-px before:bg-border-subtle first:before:hidden sm:gap-4 sm:pl-4 sm:before:inset-x-4",
        wide && "pr-3 sm:pr-4",
        className,
      )}
      {...props}
    >
      {label === undefined ? null : htmlFor ? (
        <Label id={labelId} htmlFor={htmlFor} className={labelClass}>
          {label}
        </Label>
      ) : (
        <span id={labelId} className={labelClass}>
          {label}
        </span>
      )}
      {children}
    </div>
  )
}

/** Names itself with the row's label and its own value: "Currency, EUR Euro". */
function FormPanelButton({
  id,
  labelId,
  icon = <ChevronDownIcon />,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "variant" | "size" | "asChild"> & {
  id: string
  labelId: string
  /** What a press does: the arrow of a list by default. */
  icon?: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      id={id}
      aria-labelledby={`${labelId} ${id}`}
      className={cn("min-w-0 flex-1 shrink justify-start gap-2.5 px-2 font-normal", className)}
      {...props}
    >
      {children}
      <span aria-hidden className="ml-auto text-subtle-foreground">
        {icon}
      </span>
    </Button>
  )
}

export { FormPanel, FormPanelButton, FormPanelRow, FormSection }
