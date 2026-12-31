import { useEffect, useMemo, useState } from "react"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { phraseOf } from "@/lib/docs/phrase"

/** Letters typed one after the other are one question. */
const PAUSE_MS = 200

export type Answer<Found> = { text: string; found: Found }

/**
 * The answer to what somebody types in a find field, and to nothing else: none
 * is given until the one for these words is here. `start`: words that stand in
 * the field already, and their answer if it is known.
 */
export function useAnswer<Query extends FunctionReference<"query">>(
  query: Query,
  argsOf: (text: string) => FunctionArgs<Query>,
  start: { text: string; answer?: Answer<FunctionReturnType<Query>> | null } = { text: "" },
) {
  const [typed, setTyped] = useState(start.text)
  const [asked, setAsked] = useState(start.text)
  const [known] = useState(start.answer ?? null)

  useEffect(() => {
    const pause = setTimeout(() => setAsked(typed), PAUSE_MS)
    return () => clearTimeout(pause)
  }, [typed])

  const isLooking = phraseOf(typed) !== null
  const { data, error } = useOptionalQuery(query, isLooking && phraseOf(asked) ? argsOf(asked) : "skip")
  const isAsked = isLooking && asked === typed
  const answer = useMemo((): Answer<FunctionReturnType<Query>> | null => {
    if (isAsked && data !== undefined) return { text: typed, found: data }
    return known?.text === typed ? known : null
  }, [isAsked, data, typed, known])
  const hasFailed = isAsked && error !== null

  const [hadAnswer, setHadAnswer] = useState(answer !== null)
  if (hadAnswer !== (isLooking && (hadAnswer || answer !== null))) setHadAnswer(!hadAnswer)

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
    /** Other words were answered before these: what they found is gone, and what these find is on its way. */
    isRenewing: hadAnswer && answer === null && !hasFailed,
    hasFailed,
  }
}
