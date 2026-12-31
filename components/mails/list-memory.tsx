"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { Answer } from "@/components/mails/use-answer"
import { docHref } from "@/lib/docs/places"

export type CallRow = FunctionReturnType<typeof api.docs.mail.queries.calls>["page"][number]
export type FoundInCalls = FunctionReturnType<typeof api.docs.mail.queries.searchCalls>

/** "Calls and emails" as somebody left it. */
export type LeftList = {
  typed: string
  answer: Answer<FoundInCalls> | null
  /** Threads whose hits are all shown. */
  expanded: ReadonlySet<string>
  rows: readonly CallRow[]
  top: number
}

/** Words looked for in the list `from`, and the email with them that was picked. */
type Words = { from: Id<"docs">; docId: Id<"docs">; text: string; messageId: Id<"docMessages"> | null }

/**
 * What goes from the list to a thread and back. Not in the address: what
 * somebody looks for is nobody else's business. The list is remembered one page
 * away from it, as long as "back" means that list; opened later, it starts anew.
 */
export class ListMemory {
  private path: string | null = null
  private steps = 0
  private list: { docId: Id<"docs">; left: LeftList } | null = null
  private words: Words | null = null

  /** Another page is open. */
  visit(path: string) {
    if (path === this.path) return
    this.path = path
    if (this.list) {
      this.steps = path === docHref(this.list.docId) ? 0 : this.steps + 1
      if (this.steps > 1) this.list = null
    }
    if (this.words && path !== docHref(this.words.docId) && path !== docHref(this.words.from)) this.words = null
  }

  leave(docId: Id<"docs">, left: LeftList) {
    this.list = { docId, left }
    this.steps = 0
  }

  leftAt(docId: Id<"docs">): LeftList | null {
    return this.list?.docId === docId ? this.list.left : null
  }

  /** A row was pressed; null when nothing was looked for in it. */
  hand(words: Words | null) {
    this.words = words
  }

  wordsFor(docId: Id<"docs">): Words | null {
    return this.words?.docId === docId ? this.words : null
  }
}

const ListMemoryContext = createContext<ListMemory | null>(null)

/** Null outside of Docs: nothing leads back to a list there. */
export const useListMemory = () => useContext(ListMemoryContext)

export function ListMemoryProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [memory] = useState(() => new ListMemory())
  useEffect(() => memory.visit(pathname), [memory, pathname])
  return <ListMemoryContext.Provider value={memory}>{children}</ListMemoryContext.Provider>
}
