"use client"

import { useEffect, useRef, useState, type RefObject } from "react"
import type { Editor } from "@tiptap/react"
import { EllipsisIcon, PlusIcon } from "lucide-react"
import * as actions from "@/components/docs/editor/actions"
import { ColumnItems } from "@/components/docs/editor/block-menu"
import { domAt, usePointerOver } from "@/components/docs/editor/geometry"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

type Shown = { tablePos: number; columns: number; column: number; left: number; top: number; width: number; height: number; cellLeft: number; cellWidth: number }

const STRIP = 16
const BUTTON = "absolute z-20 grid place-items-center rounded-sm bg-muted text-muted-foreground focus-ring transition-colors hover:bg-accent hover:text-foreground print:hidden"

/** `+` under and beside a table, and `…` over the column the mouse or the caret is in. */
export function TableControls({ editor, area }: { editor: Editor; area: RefObject<HTMLElement | null> }) {
  const [shown, setShown] = useState<Shown | null>(null)
  const menuOpen = useRef(false)

  const measure = (tablePos: number, pick: (cells: DOMRect[]) => number): Shown | null => {
    const wrap = area.current
    const outer = domAt(editor.view, tablePos)
    const table = outer?.matches("table") ? outer : outer?.querySelector("table")
    if (!wrap || !outer || !table) return null
    const cells = [...(table.querySelector("tr")?.children ?? [])].map((cell) => cell.getBoundingClientRect())
    if (cells.length === 0) return null
    const column = Math.max(0, pick(cells))
    const box = wrap.getBoundingClientRect()
    const rect = table.getBoundingClientRect()
    // A wide table scrolls inside the page: the controls stay on what is in sight.
    const seen = outer.getBoundingClientRect()
    const right = Math.min(rect.right, seen.right)
    const cell = cells[column]
    const cellLeft = Math.max(cell.left, seen.left)
    return {
      tablePos,
      columns: cells.length,
      column,
      left: seen.left - box.left,
      top: rect.top - box.top,
      width: right - seen.left,
      height: rect.height,
      cellLeft: cellLeft - box.left,
      cellWidth: Math.max(0, Math.min(cell.right, seen.right) - cellLeft),
    }
  }

  const atCaret = () => {
    const at = editor.isEditable && editor.view.hasFocus() ? actions.columnAtCaret(editor) : null
    return at && measure(at.tablePos, () => at.column)
  }

  usePointerOver(area, (point) => {
    if (menuOpen.current || editor.isDestroyed) return
    if (!point || !editor.isEditable) return setShown(atCaret())
    let found: Shown | null = null
    editor.state.doc.forEach((node, pos) => {
      if (found || node.type.name !== "table") return
      const rect = domAt(editor.view, pos)?.getBoundingClientRect()
      if (!rect || point.y < rect.top - 24 || point.y > rect.bottom + 24) return
      found = measure(pos, (cells) => cells.findIndex((cell, i) => point.x <= cell.right || i === cells.length - 1))
    })
    setShown(found ?? atCaret())
  })

  const refresh = useRef(atCaret)
  useEffect(() => {
    refresh.current = atCaret
  })
  useEffect(() => {
    let frame = 0
    const later = () => {
      if (menuOpen.current) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!editor.isDestroyed) setShown(refresh.current())
      })
    }
    editor.on("transaction", later)
    editor.on("blur", later)
    return () => {
      cancelAnimationFrame(frame)
      editor.off("transaction", later)
      editor.off("blur", later)
    }
  }, [editor])

  if (!shown || !editor.isEditable) return null
  const { tablePos, columns, column, left, top, width, height, cellLeft, cellWidth } = shown
  const keepSelection = (event: React.MouseEvent) => event.preventDefault()
  return (
    <>
      <button
        type="button"
        className={BUTTON}
        style={{ left, top: top + height + 3, width, height: STRIP }}
        aria-label="Add a row"
        title="Add a row"
        onMouseDown={keepSelection}
        onClick={() => actions.addTableRow(editor, tablePos)}
      >
        <PlusIcon className="size-3" aria-hidden />
      </button>
      <button
        type="button"
        className={BUTTON}
        style={{ left: left + width + 3, top, width: STRIP, height }}
        aria-label="Add a column"
        title="Add a column"
        onMouseDown={keepSelection}
        onClick={() => actions.addTableColumn(editor, tablePos, columns)}
      >
        <PlusIcon className="size-3" aria-hidden />
      </button>
      {cellWidth > STRIP ? (
        <DropdownMenu
          onOpenChange={(open) => {
            menuOpen.current = open
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={BUTTON}
              style={{ left: cellLeft + cellWidth / 2 - 12, top: top - STRIP + 2, width: 24, height: STRIP - 2 }}
              aria-label={`Column ${column + 1} options`}
              title="Column options"
              onMouseDown={keepSelection}
            >
              <EllipsisIcon className="size-3.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-auto min-w-40" onCloseAutoFocus={(event) => event.preventDefault()}>
            <ColumnItems editor={editor} tablePos={tablePos} column={column} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  )
}
