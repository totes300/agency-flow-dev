"use client"

import type { Editor } from "@tiptap/react"
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CircleDotIcon, CopyIcon, MessageSquareIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import * as actions from "@/components/docs/editor/actions"
import * as blocks from "@/components/docs/editor/blocks"
import { keyLabel } from "@/components/docs/editor/keys"
import { LINE } from "@/components/docs/editor/slash-items"
import { useDocEditorSlots } from "@/components/docs/editor/slots"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { pluralize } from "@/lib/format"

const Keys = ({ keys }: { keys: string }) => <DropdownMenuShortcut className="pl-4 tracking-normal">{keyLabel(keys)}</DropdownMenuShortcut>

/** The three things a column can do; also in the ⋮⋮ menu when it is opened from the keyboard. */
export function ColumnItems({ editor, tablePos, column }: { editor: Editor; tablePos: number; column: number }) {
  return (
    <>
      <DropdownMenuItem onSelect={() => actions.addTableColumn(editor, tablePos, column)}>
        <ArrowLeftIcon />
        Insert left
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.addTableColumn(editor, tablePos, column + 1)}>
        <ArrowRightIcon />
        Insert right
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.deleteTableColumn(editor, tablePos, column)}>
        <Trash2Icon />
        Delete column
      </DropdownMenuItem>
    </>
  )
}

function createTaskLabel(unit: blocks.Unit): string {
  if (unit.kind === "row") return "Create task from row"
  const count = unit.kind === "item" ? blocks.openCheckboxesUnder(unit.node) : 0
  return count > 0 ? `Create task with ${count} ${pluralize(count, "sub-task", "sub-tasks")}` : "Create task"
}

/** What can be done with one line, block or row. `onSlot` runs before a control hands over to other UI. */
export function BlockMenuItems({ editor, unit, byKeyboard, onSlot }: { editor: Editor; unit: blocks.Unit; byKeyboard: boolean; onSlot: () => void }) {
  const slots = useDocEditorSlots()
  const { pos, node } = unit
  const isTask = blocks.isTaskLine(node)
  const kind = blocks.kindOf(unit, editor.state.doc)
  const canCreateTask = !!slots.createTask && !isTask && (kind !== null || unit.kind === "row")
  const canComment = !!slots.onComment && (node.type.name === "image" || actions.firstWords(unit) !== null)
  const cell = byKeyboard ? actions.columnAtCaret(editor) : null
  return (
    <>
      {canCreateTask ? (
        <DropdownMenuItem
          onSelect={() => {
            onSlot()
            actions.createTaskFrom(editor, slots, unit)
          }}
        >
          <CircleDotIcon />
          {createTaskLabel(unit)}
          <Keys keys="Mod-Shift-O" />
        </DropdownMenuItem>
      ) : null}
      {canComment ? (
        <DropdownMenuItem
          onSelect={() => {
            onSlot()
            actions.commentOnUnit(editor, slots, unit)
          }}
        >
          <MessageSquareIcon />
          Comment
          <Keys keys="Mod-Shift-M" />
        </DropdownMenuItem>
      ) : null}
      {canCreateTask || canComment ? <DropdownMenuSeparator /> : null}
      {kind !== null ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <RefreshCwIcon />
            Turn into
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-48">
            {blocks.LINE_KINDS.map((to) => {
              const { icon: Icon, label, hint } = LINE[to]
              return (
                <DropdownMenuItem key={to} disabled={to === kind} onSelect={() => actions.turnUnitInto(editor, pos, to)}>
                  <Icon />
                  {label}
                  {hint ? <DropdownMenuShortcut className="pl-4 tracking-normal">{hint}</DropdownMenuShortcut> : null}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {cell ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ArrowRightIcon />
            Column
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <ColumnItems editor={editor} {...cell} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {isTask ? null : (
        <DropdownMenuItem onSelect={() => actions.duplicateUnit(editor, pos)}>
          <CopyIcon />
          Duplicate
          <Keys keys="Mod-D" />
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => actions.moveUnit(editor, pos, -1)}>
        <ArrowUpIcon />
        Move up
        <Keys keys="Mod-Shift-Up" />
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.moveUnit(editor, pos, 1)}>
        <ArrowDownIcon />
        Move down
        <Keys keys="Mod-Shift-Down" />
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.deleteUnit(editor, pos)}>
        <Trash2Icon />
        {isTask ? "Remove here, keep the task" : unit.kind === "row" ? "Delete row" : "Delete"}
      </DropdownMenuItem>
    </>
  )
}
