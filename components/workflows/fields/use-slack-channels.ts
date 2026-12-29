"use client"

import { useRef, useState } from "react"
import { useAction } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { extractErrorMessage } from "@/lib/toast-helpers"

type Answer = FunctionReturnType<typeof api.connections.listSlackChannels>
export type SlackChannel = Extract<Answer, { ok: true }>["channels"][number]

const FAILED = "Slack did not answer. Try again."

/** The channels as Slack has them now. The last ones stay while they load again. */
export function useSlackChannels() {
  const list = useAction(api.connections.listSlackChannels)
  const [channels, setChannels] = useState<readonly SlackChannel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const isRunning = useRef(false)

  const load = async () => {
    if (isRunning.current) return
    isRunning.current = true
    setIsLoading(true)
    try {
      const answer = await list({})
      if (answer.ok) setChannels(answer.channels)
      setError(answer.ok ? null : answer.error)
    } catch (failure) {
      setError(extractErrorMessage(failure, FAILED))
    } finally {
      isRunning.current = false
      setIsLoading(false)
    }
  }
  return { channels, error, isLoading, load }
}
