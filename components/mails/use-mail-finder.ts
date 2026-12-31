import { useEffect, useMemo, useState } from "react"
import type { FunctionArgs, FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { phraseOf } from "@/lib/docs/phrase"

type Found = FunctionReturnType<typeof api.docs.mail.queries.find>
export type FoundThread = Found["threads"][number]
export type MailHit = FoundThread["hits"][number]
export type PickedHit = { docId: Id<"docs">; messageId: Id<"docMessages"> }

/** Letters typed one after the other are one question. */
const PAUSE_MS = 200

export type MailFinder = ReturnType<typeof useMailFinder>

/**
 * Finding words in the emails of a task or a thread: what is typed, the hits,
 * and the one somebody stands at. `order`: the threads as they stand on the
 * screen, so the hits go the same way.
 */
export function useMailFinder(where: FunctionArgs<typeof api.docs.mail.queries.find>["where"], order: readonly Id<"docs">[]) {
  const [typed, setTyped] = useState("")
  const [asked, setAsked] = useState("")
  const [answer, setAnswer] = useState<{ text: string; found: Found } | null>(null)
  // "first": the first hit, as soon as there is one. A new object is a new step, also to the same email.
  const [pick, setPick] = useState<PickedHit | "first" | null>(null)

  useEffect(() => {
    const pause = setTimeout(() => setAsked(typed), PAUSE_MS)
    return () => clearTimeout(pause)
  }, [typed])

  const isLooking = phraseOf(typed) !== null
  const { data, error } = useOptionalQuery(api.docs.mail.queries.find, isLooking && phraseOf(asked) ? { where, text: asked } : "skip")
  // The last answer stays until the next one is here, so the list does not blink with every letter.
  if (!isLooking && answer) setAnswer(null)
  if (isLooking && data && (data !== answer?.found || asked !== answer.text)) setAnswer({ text: asked, found: data })

  const found = answer?.found
  const threads = useMemo(() => {
    const place = (docId: Id<"docs">) => (order.includes(docId) ? order.indexOf(docId) : order.length)
    return [...(found?.threads ?? [])].sort((a, b) => place(a.docId) - place(b.docId))
  }, [found, order])
  const hits = useMemo(() => threads.flatMap(({ docId, hits }) => hits.map(({ messageId }): PickedHit => ({ docId, messageId }))), [threads])
  const isCurrent = answer !== null && answer.text === typed
  if (pick === "first" && isCurrent) setPick(hits[0] ? { ...hits[0] } : null)

  const picked = pick === "first" ? null : pick
  const index = picked ? hits.findIndex(({ messageId }) => messageId === picked.messageId) : -1
  const phrase = useMemo(() => (answer ? phraseOf(answer.text) : null), [answer])

  return {
    typed,
    phrase,
    threads,
    /** The hit somebody stands at; the list of hits is shown while there is none. */
    picked: index < 0 ? null : picked,
    index,
    isListing: answer !== null && index < 0,
    hasFailed: isLooking && error !== null,
    total: found?.total ?? 0,
    isAtLeast: found?.incomplete ?? false,
    type: (text: string) => {
      setTyped(text)
      setPick(null)
    },
    pick: setPick as (hit: PickedHit | "first") => void,
    step: (by: 1 | -1) => {
      if (!isLooking) return
      if (index >= 0 && isCurrent) return setPick({ ...hits[(index + by + hits.length) % hits.length] })
      setAsked(typed)
      setPick("first")
    },
    clear: () => {
      setTyped("")
      setAsked("")
      setPick(null)
    },
  }
}
