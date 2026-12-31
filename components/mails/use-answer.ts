import { useEffect, useState } from "react"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { phraseOf } from "@/lib/docs/phrase"

/** Letters typed one after the other are one question. */
const PAUSE_MS = 200

export type Answer<Found> = { text: string; found: Found }

/**
 * The answer to what somebody types in a find field. The last one stays until
 * the next is here, so the list does not blink with every letter. `start`:
 * words that stand in the field already, and their answer if it is known.
 */
export function useAnswer<Query extends FunctionReference<"query">>(
  query: Query,
  argsOf: (text: string) => FunctionArgs<Query>,
  start: { text: string; answer?: Answer<FunctionReturnType<Query>> | null } = { text: "" },
) {
  const [typed, setTyped] = useState(start.text)
  const [asked, setAsked] = useState(start.text)
  const [answer, setAnswer] = useState<Answer<FunctionReturnType<Query>> | null>(start.answer ?? null)

  useEffect(() => {
    const pause = setTimeout(() => setAsked(typed), PAUSE_MS)
    return () => clearTimeout(pause)
  }, [typed])

  const isLooking = phraseOf(typed) !== null
  const { data, error } = useOptionalQuery(query, isLooking && phraseOf(asked) ? argsOf(asked) : "skip")
  if (!isLooking && answer) setAnswer(null)
  if (isLooking && data !== undefined && (data !== answer?.found || asked !== answer?.text)) setAnswer({ text: asked, found: data })

  return {
    typed,
    type: setTyped,
    /** Without the pause. */
    askNow: () => setAsked(typed),
    clear: () => {
      setTyped("")
      setAsked("")
    },
    answer,
    isLooking,
    hasFailed: isLooking && error !== null,
  }
}
