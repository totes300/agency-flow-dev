"use client"

import { useMemo } from "react"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { UserAvatar } from "@/components/user-avatar"
import type { CellContext, ColumnKey } from "@/components/task-view/columns"
import { listTemplate, type ListLayout } from "@/components/task-view/column-rules"
import { GroupHeaderRow } from "@/components/task-view/group-header"
import { TaskPeek } from "@/components/task-view/peek/task-peek"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"
import { TaskRow } from "@/components/task-view/task-row"
import { TaskGrid } from "@/components/task-view/task-table"
import type { TodayMarks } from "@/components/task-view/today-mark"
import { onTodayOf } from "@/components/task-view/today-state"

export type TeamTodayResult = FunctionReturnType<typeof api.tasks.today.teamToday>

/**
 * The admins' "Today" tab on Tasks (docs/prd-today.md): everybody's Today one
 * under the other, each in the person's own order, people with nothing on it
 * too. The star takes the task off that one person's list.
 */
export function TeamToday({
  people,
  rowById,
  columns,
  layout,
  ctx,
  me,
  takeOff,
  focusedId,
  openId,
  onOpen,
}: {
  people: TeamTodayResult["people"]
  rowById: ReadonlyMap<Id<"tasks">, TaskRowModel>
  columns: readonly ColumnKey[]
  layout?: ListLayout
  ctx: CellContext
  me: Id<"users"> | null
  takeOff: (taskId: Id<"tasks">, userId: Id<"users">) => void
  focusedId: Id<"tasks"> | null
  openId: string | null
  onOpen: (taskId: Id<"tasks">) => void
}) {
  return (
    <TaskPeek rowOf={(id) => rowById.get(id)} ctx={ctx}>
      <TaskGrid columns={columns} template={listTemplate(columns, layout)}>
        {people.map(({ userId, off, taskIds }, i) => {
          const person = ctx.memberById.get(userId)
          if (!person) return null
          return (
            <PersonToday
              key={userId}
              person={person}
              isFirst={i === 0}
              off={off}
              rows={taskIds.flatMap((id) => rowById.get(id) ?? [])}
              columns={columns}
              ctx={ctx}
              me={me}
              takeOff={takeOff}
              focusedId={focusedId}
              openId={openId}
              onOpen={onOpen}
            />
          )
        })}
      </TaskGrid>
    </TaskPeek>
  )
}

function PersonToday({
  person,
  isFirst,
  off,
  rows,
  columns,
  ctx,
  me,
  takeOff,
  focusedId,
  openId,
  onOpen,
}: {
  person: MemberRef
  isFirst: boolean
  off: boolean
  rows: readonly TaskRowModel[]
} & Pick<Parameters<typeof TeamToday>[0], "columns" | "ctx" | "me" | "takeOff" | "focusedId" | "openId" | "onOpen">) {
  const ownCtx = useMemo<CellContext>(() => {
    const state = onTodayOf(person._id, me, ctx.memberById)
    const marks: TodayMarks = {
      stateFor: () => state,
      press: (row) => takeOff(row.task._id, person._id),
      withoutKey: true,
    }
    return { ...ctx, marks }
  }, [ctx, me, person._id, takeOff])

  return (
    <div role="rowgroup" aria-label={person.name}>
      <GroupHeaderRow
        isFirst={isFirst}
        label={person.name}
        count={rows.length > 0 ? rows.length : null}
        icon={<UserAvatar size="xs" name={person.name} imageUrl={person.imageUrl} />}
        note={off ? "Off today" : undefined}
      />
      {rows.map((row) => (
        <TaskRow
          key={row.task._id}
          row={row}
          columns={columns}
          ctx={ownCtx}
          isSelected={false}
          hasSelection={false}
          isFocused={focusedId === row.task._id}
          isOpen={openId === row.task._id}
          onOpen={onOpen}
        />
      ))}
      {rows.length === 0 && !off ? (
        <div role="row">
          <p role="gridcell" className="mx-2 flex h-9 items-center pl-11.5 text-ui text-muted-foreground">
            Nothing on Today yet
          </p>
        </div>
      ) : null}
    </div>
  )
}
