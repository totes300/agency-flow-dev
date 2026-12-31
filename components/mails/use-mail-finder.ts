import { useMemo, useState } from "react"
import type { FunctionArgs, FunctionReturnType } from "convex/server"
import { useAnswer } from "@/components/mails/use-answer"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { phraseOf } from "@/lib/docs/phrase"

type Found = FunctionReturnType<typeof api.docs.mail.queries.find>
export type FoundThread = Found["threads"][number]
export type MailHit = FoundThread["hits"][number]
export type PickedHit = { docId: Id<"docs">; messageId: Id<"docMessages"> }

export type MailFinder = ReturnType<typeof useMailFinder>

/**
 * Finding words in the emails of a task or a thread: what is typed, the hits,
 * and the one somebody stands at. `order`: the threads as they stand on the
 * screen, so the hits go the same way. `start`: words looked for already, and
 * the hit somebody comes for.
 */
export function useMailFinder(where: FunctionArgs<typeof api.docs.mail.queries.find>["where"], order: readonly Id<"docs">[], start?: { text: string; hit: PickedHit | null }) {
  const { typed, type, askNow, clear, answer, isLooking, isRenewing, hasFailed } = useAnswer(api.docs.mail.queries.find, (text) => ({ where, text }), start)
  // "first": the first hit, as soon as there is one. A new object is a new step, also to the same email.
  const [pick, setPick] = useState<PickedHit | "first" | null>(start?.hit ?? null)

  const found = answer?.found
  const threads = useMemo(() => {
    const place = (docId: Id<"docs">) => (order.includes(docId) ? order.indexOf(docId) : order.length)
    return [...(found?.threads ?? [])].sort((a, b) => place(a.docId) - place(b.docId))
  }, [found, order])
  const hits = useMemo(() => threads.flatMap(({ docId, hits }) => hits.map(({ messageId }): PickedHit => ({ docId, messageId }))), [threads])
  if (pick === "first" && answer) setPick(hits[0] ? { ...hits[0] } : null)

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
    isListing: (answer !== null || isRenewing) && index < 0,
    /** The hits of these words are not here yet, and those of the last ones are gone. */
    isRenewing,
    /** Also while a hit somebody came for is still being looked up. */
    isStepping: picked !== null && (index >= 0 || (answer === null && !hasFailed)),
    hasFailed,
    total: found?.total ?? 0,
    isAtLeast: found?.incomplete ?? false,
    type: (text: string) => {
      type(text)
      setPick(null)
    },
    pick: setPick as (hit: PickedHit | "first") => void,
    step: (by: 1 | -1) => {
      if (!isLooking) return
      if (index >= 0) return setPick({ ...hits[(index + by + hits.length) % hits.length] })
      askNow()
      setPick("first")
    },
    clear: () => {
      clear()
      setPick(null)
    },
  }
}
