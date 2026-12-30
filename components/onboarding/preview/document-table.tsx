import type { ComponentProps } from "react"
import { TableCell, TableHead } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/** `window`: the size of the app's document. `phone`: a step smaller, for under the questions. */
export type DocumentSize = "window" | "phone"

/** The rows of a table with a total: the line above the total is the strong one. */
export const LINES_BODY = "[&_tr:last-child]:border-b [&_tr:last-child]:border-border"

/** The first column takes what is left and wraps; the numbers never do. */
const COLUMN = "px-0 text-right not-first:pl-4 first:w-full first:text-left"

/** A plain `<table>` with the app's rows: its `Table` scrolls sideways, which would cut the mark around a value. */
export function DocumentTable({ size, className, ...props }: ComponentProps<"table"> & { size: DocumentSize }) {
  return (
    <table
      className={cn(
        "w-full tabular-nums",
        size === "window" ? "[&_th]:h-7" : "[&_td]:not-first:pl-2 [&_th]:h-6 [&_th]:text-3xs [&_th]:not-first:pl-2",
        className,
      )}
      {...props}
    />
  )
}

export function HeadCell({ className, ...props }: ComponentProps<typeof TableHead>) {
  return <TableHead className={cn(COLUMN, className)} {...props} />
}

export function Cell({ className, ...props }: ComponentProps<typeof TableCell>) {
  return <TableCell className={cn(COLUMN, "py-1.5 first:wrap-anywhere first:whitespace-normal", className)} {...props} />
}
