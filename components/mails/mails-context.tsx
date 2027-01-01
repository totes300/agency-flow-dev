"use client"

import { createContext, useContext } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { Phrase } from "@/lib/docs/phrase"

export type Mails = {
  /** The task the emails are shown on: its own key says nothing there. */
  taskId?: Id<"tasks">
  /** Opens another task in place. Without it its key is a plain link. */
  onOpenTask?: (taskId: Id<"tasks">) => void
  /** The words somebody looks for, and the email they stand at. */
  found: { phrase: Phrase; messageId: string | null } | null
  /** The words of an email are on the screen. */
  onTextShown?: (messageId: string) => void
}

const MailsContext = createContext<Mails>({ found: null })

export const MailsProvider = MailsContext.Provider
export const useMails = () => useContext(MailsContext)
