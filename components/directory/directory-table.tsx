import type { ComponentProps } from "react"
import { Table } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/** A compact, edge-to-edge directory table with the task list's rows. */
export function DirectoryTable({
  className,
  ...props
}: ComponentProps<typeof Table>) {
  return (
    <Table
      variant="list"
      className={cn(
        "min-w-190 table-fixed text-ui [&_th]:px-3 [&_tr:not([data-group])>td]:h-11 [&_tr:not([data-group])>td]:px-3 [&_tr:not([data-group])>td]:py-1.5 [&_th:first-child]:pl-4 [&_tr:not([data-group])>td:first-child]:pl-4 [&_th:last-child]:pr-2 [&_tr:not([data-group])>td:last-child]:pr-2 [&_tbody]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}
