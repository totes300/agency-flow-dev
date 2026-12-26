"use client"

import { useMemo, useRef, useState, type ReactNode } from "react"
import { Extension, type Editor, type Range } from "@tiptap/core"
import { PluginKey } from "@tiptap/pm/state"
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion"
import { SuggestionDropdown } from "@/components/tasks/suggestion-dropdown"

export type OpenMenu = { editor: Editor; range: Range; query: string; clientRect: (() => DOMRect | null) | null }
type KeyHandler = (props: SuggestionKeyDownProps) => boolean

/**
 * A menu that opens while this person types after `char`: not when the caret
 * wanders there, not when someone else types, and not again after Escape.
 */
export function useSuggestionMenu(name: string, char: string) {
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const keyDown = useRef<KeyHandler | null>(null)

  const extension = useMemo(
    () =>
      Extension.create({
        name,
        // Before the lists and the shortcuts: Enter and Tab pick from an open menu.
        priority: 2000,
        addProseMirrorPlugins() {
          let open = false
          let dismissed: number | null = null
          const show = (props: SuggestionProps) => {
            open = true
            setMenu({ editor: props.editor, range: props.range, query: props.query, clientRect: props.clientRect ?? null })
          }
          return [
            Suggestion({
              editor: this.editor,
              pluginKey: new PluginKey(name),
              char,
              allowSpaces: true,
              items: () => [],
              allow: ({ state, range }) => {
                const $from = state.doc.resolve(range.from)
                return this.editor.isEditable && !$from.parent.type.spec.code && !$from.marks().some((mark) => mark.type.name === "code")
              },
              shouldShow: ({ range, query, transaction }) => {
                if (dismissed !== null) {
                  dismissed = transaction.mapping.map(dismissed, -1)
                  if (dismissed === range.from) return false
                  dismissed = null
                }
                if (query.startsWith(" ")) return false
                return open || (transaction.docChanged && transaction.getMeta("rebased") === undefined && !transaction.getMeta("history$"))
              },
              render: () => ({
                onStart: show,
                onUpdate: show,
                onKeyDown: (props) => {
                  if (props.event.key === "Escape") {
                    dismissed = props.range.from
                    return false
                  }
                  if (props.event.key === "Tab" && !props.event.shiftKey) {
                    return keyDown.current?.({ ...props, event: new KeyboardEvent("keydown", { key: "Enter" }) }) ?? false
                  }
                  return keyDown.current?.(props) ?? false
                },
                onExit: () => {
                  open = false
                  setMenu(null)
                },
              }),
            }),
          ]
        },
      }),
    [name, char],
  )
  return { menu, extension, keyDown }
}

/** Wide enough for a long page name, and never wider than a phone. */
const MENU_WIDTH = 310

export function SuggestionMenu<T>({
  label,
  menu,
  items,
  keyDown,
  onPick,
  itemKey,
  groupOf,
  children,
}: {
  label: string
  menu: OpenMenu
  items: T[]
  keyDown: React.MutableRefObject<KeyHandler | null>
  onPick: (item: T) => void
  itemKey: (item: T) => string
  groupOf?: (item: T) => string
  children: (item: T) => ReactNode
}) {
  return (
    <SuggestionDropdown
      aria-label={label}
      items={items}
      onSelect={onPick}
      clientRect={menu.clientRect}
      onKeyDownRef={keyDown}
      renderItem={children}
      keyExtractor={itemKey}
      groupOf={groupOf}
      maxWidth={MENU_WIDTH}
      owner={menu.editor.view.dom}
      itemClassName="min-w-48 gap-2.5 px-2.5 py-1.5 text-ui"
    />
  )
}
