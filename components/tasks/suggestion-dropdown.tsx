"use client"

import { Fragment, useState, useEffect, useId, useRef } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import type { SuggestionKeyDownProps } from "@tiptap/suggestion"

const DROPDOWN_OFFSET = 4

export interface SuggestionDropdownProps<T> {
  items: T[]
  onSelect: (item: T) => void
  clientRect: (() => DOMRect | null) | null | undefined
  onKeyDownRef: React.MutableRefObject<((e: SuggestionKeyDownProps) => boolean) | null>
  renderItem: (item: T) => React.ReactNode
  keyExtractor: (item: T) => string
  itemClassName?: string
  /** The heading of an item's group, shown above the first item of each group. */
  groupOf?: (item: T) => string
  /** Widest the menu gets, in px: keeps it inside the screen on a phone. */
  maxWidth?: number
  /** The text field that keeps the focus: it tells a screen reader which item is chosen. */
  owner?: HTMLElement
  "aria-label"?: string
}

export function SuggestionDropdown<T>({
  items,
  onSelect,
  clientRect,
  onKeyDownRef,
  renderItem,
  keyExtractor,
  itemClassName,
  groupOf,
  maxWidth,
  owner,
  "aria-label": ariaLabel,
}: SuggestionDropdownProps<T>) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const activeIndex = Math.min(selectedIndex, Math.max(items.length - 1, 0))

  // Reset selection to the first item when the list changes (e.g. the user
  // types to filter). Adjust-state-during-render (React's blessed pattern for
  // deriving from a changed prop) instead of a sync effect.
  const [prevItems, setPrevItems] = useState(items)
  if (items !== prevItems) {
    setPrevItems(items)
    setSelectedIndex(0)
  }

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const selected = list.querySelectorAll<HTMLElement>("[role=option]")[activeIndex]
    selected?.scrollIntoView({ block: "nearest" })
  }, [activeIndex])

  const hasItems = items.length > 0
  useEffect(() => {
    if (!owner || !hasItems) return
    owner.setAttribute("aria-haspopup", "listbox")
    owner.setAttribute("aria-controls", listId)
    owner.setAttribute("aria-activedescendant", `${listId}-${activeIndex}`)
    return () => {
      for (const name of ["aria-haspopup", "aria-controls", "aria-activedescendant"]) owner.removeAttribute(name)
    }
  }, [owner, hasItems, listId, activeIndex])

  useEffect(() => {
    onKeyDownRef.current = ({ event }: SuggestionKeyDownProps) => {
      if (items.length === 0) return false
      if (event.key === "ArrowUp") {
        setSelectedIndex((i) => (i + items.length - 1) % items.length)
        return true
      }
      if (event.key === "ArrowDown") {
        setSelectedIndex((i) => (i + 1) % items.length)
        return true
      }
      if (event.key === "Enter") {
        const item = items[activeIndex]
        if (item) onSelect(item)
        return true
      }
      if (event.key === "Escape") {
        return true
      }
      return false
    }
    return () => { onKeyDownRef.current = null }
  }, [activeIndex, items, onKeyDownRef, onSelect])

  if (items.length === 0) return null

  const rect = clientRect?.()
  if (!rect) return null
  if (typeof document === "undefined") return null

  // Flip upward when the caret is close enough to the bottom edge that a
  // downward-opening menu would overflow the viewport — the composer sits at
  // the bottom of the screen, so this is the common case there.
  const maxHeight = 288 // matches max-h-72
  const spaceBelow = window.innerHeight - rect.bottom
  const openAbove = spaceBelow < maxHeight + DROPDOWN_OFFSET && rect.top > spaceBelow
  const left = maxWidth ? Math.max(8, Math.min(rect.left, window.innerWidth - maxWidth - 8)) : rect.left
  const style: React.CSSProperties = {
    left,
    maxWidth,
    ...(openAbove ? { bottom: window.innerHeight - rect.top + DROPDOWN_OFFSET } : { top: rect.bottom + DROPDOWN_OFFSET }),
  }

  return createPortal(
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={ariaLabel}
      className="fixed z-50 max-h-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
      style={style}
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.map((item, index) => {
        const group = groupOf?.(item)
        return (
          <Fragment key={keyExtractor(item)}>
            {group && (index === 0 || group !== groupOf?.(items[index - 1])) ? (
              <div role="presentation" className="px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
                {group}
              </div>
            ) : null}
            <button
              type="button"
              role="option"
              id={`${listId}-${index}`}
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onClick={() => onSelect(item)}
              className={cn(
                "flex w-full items-center rounded-md text-left transition-colors",
                index === activeIndex
                  ? "bg-accent text-accent-foreground"
                  : "text-popover-foreground hover:bg-muted-subtle",
                itemClassName,
              )}
            >
              {renderItem(item)}
            </button>
          </Fragment>
        )
      })}
    </div>,
    document.body,
  )
}
