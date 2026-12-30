"use client"

import { useState, type ReactNode } from "react"
import { DragDropProvider } from "@dnd-kit/react"
import { isSortable, useSortable, type UseSortableInput } from "@dnd-kit/react/sortable"
import { CollisionPriority, CollisionType } from "@dnd-kit/abstract"
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom"
import type { NestedGroup, TaskBlock } from "@/components/task-view/row-model"
import type { DragProps } from "@/components/task-view/task-row"
import { cn } from "@/lib/utils"

/** Same setup as the board: pointer after 5px (a click still opens), keyboard on the focused grip. */
export const LIST_DRAG_SENSORS = [
  PointerSensor.configure({ activationConstraints: [new PointerActivationConstraints.Distance({ value: 5 })] }),
  KeyboardSensor,
]
const NOT_DRAGGABLE: NonNullable<UseSortableInput["sensors"]> = []

/**
 * A block is hit only on its first line, by the pointer's height. Against the
 * full height of a parent with many sub-tasks, the dragged row would swap back
 * and forth on every move.
 */
const firstLineUnderPointer: NonNullable<UseSortableInput["collisionDetector"]> = ({ dragOperation, droppable }) => {
  const line = droppable.shape?.boundingRectangle
  const y = dragOperation.position.current.y
  if (!line || y < line.top || y > line.bottom) return null
  return { id: droppable.id, value: 1, type: CollisionType.PointerIntersection, priority: CollisionPriority.High }
}

/**
 * What a block's element carries: its name for `useGlide` (a task that is in
 * several groups at once is a different part in each) and the line under it.
 */
function blockProps(group: NestedGroup, block: TaskBlock) {
  const isInSeveral = group.header.kind === "assignee" || group.header.kind === "label"
  return {
    "data-glide": isInSeveral ? `${group.key}:${block.id}` : block.id,
    className: cn("has-data-lit:z-1", block === group.blocks.at(-1) ? "relative" : "block-line"),
  }
}

/** One block's content; `drag` goes on its first line. `dragged` = this block is being moved: only that line shows. */
type RenderBlock = (block: TaskBlock, drag: DragProps, dragged: boolean) => ReactNode

/**
 * A group's blocks. In manual order the group is its own sortable list whose
 * unit is the block: a parent moves with its sub-tasks, which are hidden
 * while it is dragged. Context lines keep their place in the order but can't
 * be dragged themselves.
 */
export function TaskBlocks({
  group,
  onReorder,
  children,
}: {
  group: NestedGroup
  /** `from` and `to` count blocks. Null = the list has no manual order. */
  onReorder: ((group: NestedGroup, from: number, to: number) => void) | null
  children: RenderBlock
}) {
  const [draggedId, setDraggedId] = useState<string | null>(null)
  if (!onReorder) {
    return group.blocks.map((block) => (
      <div key={block.id} role="rowgroup" {...blockProps(group, block)}>
        {children(block, {}, false)}
      </div>
    ))
  }
  const sortableId = (block: TaskBlock) => `${group.key}:${block.id}`
  return (
    <DragDropProvider
      sensors={LIST_DRAG_SENSORS}
      // Before, not on start: dnd-kit measures the block after this has rendered.
      onBeforeDragStart={(event) => setDraggedId(String(event.operation.source?.id ?? ""))}
      onDragEnd={(event) => {
        setDraggedId(null)
        if (event.canceled) return
        const { source } = event.operation
        if (!isSortable(source)) return
        const { initialIndex, index } = source
        if (initialIndex !== index) onReorder(group, initialIndex, index)
      }}
    >
      {group.blocks.map((block, index) => (
        <SortableBlock key={block.id} {...blockProps(group, block)} id={sortableId(block)} index={index} draggable={block.row !== null && !block.row.task.parentTaskId}>
          {(drag) => children(block, drag, draggedId === sortableId(block))}
        </SortableBlock>
      ))}
    </DragDropProvider>
  )
}

function SortableBlock({
  id,
  index,
  draggable,
  children,
  ...props
}: ReturnType<typeof blockProps> & {
  id: string
  index: number
  draggable: boolean
  children: (drag: DragProps) => ReactNode
}) {
  const { ref, targetRef, handleRef, isDragging } = useSortable({
    id,
    index,
    collisionDetector: firstLineUnderPointer,
    sensors: draggable ? undefined : NOT_DRAGGABLE,
  })
  return (
    <div ref={ref} role="rowgroup" {...props}>
      {children({ setRowElement: targetRef, setHandleElement: draggable ? handleRef : undefined, isDragging })}
    </div>
  )
}
