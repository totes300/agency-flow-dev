"use client"

import type { ReactNode } from "react"
import { LabelNavIcon, ProjectsNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { EmptyValue, PROPERTY_BUTTON, PROPERTY_PAD, ROW_REVEAL, menuButton, repeatsParent, type CellContext, type RowNest } from "@/components/task-view/row-parts"
import type { TaskRowModel } from "@/components/task-view/row-model"

/**
 * Client · Category: two properties that say where a task belongs, in one cell.
 *
 * - With a client, a press filters the list to it, and a second one clears
 *   that; pointing at it shows the project (`TaskPeek`). A task's client hardly
 *   ever changes; the task panel and the selection bar move it to another
 *   project.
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
        {client.name}
        {category && !isRepeated ? <> <span className="text-subtle-foreground">·</span> {category}</> : null}
      </Truncated>
    )
    const { onFilterClient, clientFilter } = ctx
    // Without a project there is no card, so a cut name has its tooltip.
    const says = row.project ? { "data-peek": "project" } : { title: label }
    if (!onFilterClient) return <span className={cn("flex h-7 min-w-0 items-center rounded-md data-peeked:bg-accent data-peeked:text-foreground", PROPERTY_PAD)} {...says}>{text}</span>
    return (
      <Button
        variant="row"
        size="sm"
        className={PROPERTY_BUTTON}
        aria-label={`${label}: show ${clientFilter ? "all clients" : "only this client"}`}
        aria-pressed={clientFilter?.has(client._id) ?? false}
        {...says}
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
      <EmptyValue ctx={ctx} kind="project" taskId={row.task._id} label="Set project" icon={ProjectsNavIcon} />
    ) : null
  }
  // Under its parent the client is left out because it is the same; so is the category.
  if (!showsCategory || (isRepeated && (showsClient || !ctx.canEditBilling)) || (isNested && !category)) return null
  if (!ctx.canEditBilling) return <span className={cn("flex min-w-0", PROPERTY_PAD)}><Truncated>{category}</Truncated></span>
  if (!category) return <EmptyValue ctx={ctx} kind="category" taskId={row.task._id} label="Set category" icon={LabelNavIcon} />
  return (
    <Button
      {...menuButton(ctx, "category", row.task._id)}
      className={cn(PROPERTY_BUTTON, isRepeated && ROW_REVEAL)}
      aria-label={`Category: ${category}`}
    >
      <Truncated>{category}</Truncated>
    </Button>
  )
}

const Truncated = ({ children }: { children: ReactNode }) => <span className="min-w-0 truncate">{children}</span>
