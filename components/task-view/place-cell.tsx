"use client"

import type { ReactNode } from "react"
import { ClientsNavIcon, LabelNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { EmptyHint, PROPERTY_BUTTON, ROW_REVEAL, menuButton, repeatsParent, type CellContext, type RowNest } from "@/components/task-view/row-parts"
import type { TaskRowModel } from "@/components/task-view/row-model"

/**
 * Client · Category: two properties that say where a task belongs, in one cell.
 *
 * - With a client, a press filters the list to it, and a second one clears
 *   that. A task's client hardly ever changes; the task panel and the
 *   selection bar move it to another project.
 * - Without a project the cell offers to set one.
 * - In a list that says the client elsewhere (a project's own tab, grouped by
 *   client) the category is left, and is edited here.
 */
export function PlaceCell({ row, ctx, nest }: { row: TaskRowModel; ctx: CellContext; nest: RowNest | undefined }) {
  const { client: showsClient, category: showsCategory } = ctx.place ?? { client: true, category: true }
  const client = showsClient && !repeatsParent(row, nest, "client") ? row.client : null
  const category = showsCategory ? (row.workCategory?.name ?? null) : null
  const isRepeated = repeatsParent(row, nest, "category")

  if (client) {
    const label = [client.name, isRepeated ? null : category].filter(Boolean).join(" · ")
    const text = (
      <Truncated>
        <span className="group-hover/button:text-foreground">{client.name}</span>
        {category && !isRepeated ? <> <span className="text-subtle-foreground">·</span> {category}</> : null}
      </Truncated>
    )
    const { onFilterClient, clientFilter } = ctx
    if (!onFilterClient) return <span className="flex min-w-0 px-1.5" title={label}>{text}</span>
    return (
      <Button
        variant="row"
        size="sm"
        className={cn(PROPERTY_BUTTON, "w-auto max-w-full")}
        title={`${label}: click to show ${clientFilter ? "all clients" : "only this client"}`}
        aria-pressed={clientFilter?.has(client._id) ?? false}
        data-client-name={client.name}
        onClick={(e) => {
          e.stopPropagation()
          onFilterClient(client._id)
        }}
      >
        {text}
      </Button>
    )
  }

  const isNested = nest?.parent !== undefined
  // Members change neither project nor category (D5); a sub-task moves with its parent (T8).
  if (showsClient && !row.project && !category && !row.task.parentTaskId) {
    return ctx.canEditBilling ? (
      <Button {...menuButton(ctx, "project", row.task._id)} className={PROPERTY_BUTTON} aria-label="Set project">
        <EmptyHint icon={ClientsNavIcon} />
      </Button>
    ) : null
  }
  // Under its parent the client is left out because it is the same; so is the category.
  if (!showsCategory || (isRepeated && (showsClient || !ctx.canEditBilling)) || (isNested && !category)) return null
  if (!ctx.canEditBilling) return <span className="flex min-w-0 px-1.5"><Truncated>{category}</Truncated></span>
  return (
    <Button
      {...menuButton(ctx, "category", row.task._id)}
      className={PROPERTY_BUTTON}
      aria-label={category ? `Category: ${category}` : "Set category"}
    >
      {category ? <span className={cn("truncate", isRepeated && ROW_REVEAL)}>{category}</span> : <EmptyHint icon={LabelNavIcon} />}
    </Button>
  )
}

const Truncated = ({ children }: { children: ReactNode }) => <span className="min-w-0 truncate">{children}</span>
