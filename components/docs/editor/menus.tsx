"use client"

import { useEffect, useMemo, useState } from "react"
import { inTable } from "@/components/docs/editor/blocks"
import type { ImagePicker } from "@/components/docs/editor/images"
import { mentionItems, type MentionItem, type PageHit, type SearchPages } from "@/components/docs/editor/mention-items"
import { runSlashItem, slashItems } from "@/components/docs/editor/slash-items"
import { useDocEditorSlots } from "@/components/docs/editor/slots"
import { SuggestionMenu, type OpenMenu, type useSuggestionMenu } from "@/components/docs/editor/suggestion-menu"
import { Tag } from "@/components/ui/tag"
import { fold, type Person } from "@/components/docs/editor/typed-chips"

type KeyDown = ReturnType<typeof useSuggestionMenu>["keyDown"]

export function SlashMenu({ menu, keyDown, pickImages }: { menu: OpenMenu; keyDown: KeyDown; pickImages: ImagePicker }) {
  const slots = useDocEditorSlots()
  const { editor, range, query } = menu
  const canCreateTask = !!slots.createTask
  const isInTable = inTable(editor.state.doc, Math.min(range.from, editor.state.doc.content.size))
  const items = useMemo(() => slashItems(query, { inTable: isInTable, canCreateTask }), [query, isInTable, canCreateTask])
  return (
    <SuggestionMenu
      label="Add to the page"
      menu={menu}
      items={items}
      keyDown={keyDown}
      itemKey={(item) => item.label}
      onPick={(item) => runSlashItem(editor, range, item, { slots, pickImages })}
    >
      {(item) => (
        <>
          <item.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex-1">{item.label}</span>
          {item.hint ? <kbd className="pl-4 font-sans text-xs text-muted-foreground">{item.hint}</kbd> : null}
        </>
      )}
    </SuggestionMenu>
  )
}

const SEARCH_DELAY_MS = 150
const NO_PAGES: { query: string; hits: PageHit[] } = { query: "", hits: [] }

/** Until the search has answered for `query`, only the earlier hits whose title has its words. */
const hitsFor = (query: string, { query: asked, hits }: typeof NO_PAGES) =>
  asked === query ? hits : hits.filter((hit) => fold(hit.title).includes(fold(query.trim())))

export function MentionMenu({ menu, keyDown, people, searchPages }: { menu: OpenMenu; keyDown: KeyDown; people: readonly Person[]; searchPages?: SearchPages }) {
  const { editor, range, query } = menu
  const [pages, setPages] = useState(NO_PAGES)

  useEffect(() => {
    if (!searchPages) return
    let current = true
    const timer = setTimeout(() => {
      searchPages(query.trim()).then(
        (hits) => {
          if (current) setPages({ query, hits })
        },
        // People and dates still work without it.
        () => {
          if (current) setPages(NO_PAGES)
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [searchPages, query])

  const items = useMemo(() => mentionItems(query, people, hitsFor(query, pages), new Date()), [query, people, pages])
  const pick = (item: MentionItem) => {
    editor
      .chain()
      .focus()
      .insertContentAt(range, [item.chip, { type: "text", text: " " }])
      .run()
  }
  return (
    <SuggestionMenu
      label={people.some((p) => p.isAgent) ? "Mention a person, an agent, a date or a page" : "Mention a person, a date or a page"}
      menu={menu}
      items={items}
      keyDown={keyDown}
      itemKey={(item) => item.key}
      groupOf={(item) => item.group}
      onPick={pick}
    >
      {(item) => (
        <>
          <span className={item.group === "Agents" ? "min-w-0 truncate" : "min-w-0 shrink-0 truncate"}>{item.label}</span>
          {item.group === "Agents" ? <Tag className="ml-auto shrink-0">Agent</Tag> : null}
          {item.detail ? <span className="ml-auto min-w-0 truncate pl-4 text-xs text-muted-foreground">{item.detail}</span> : null}
        </>
      )}
    </SuggestionMenu>
  )
}
