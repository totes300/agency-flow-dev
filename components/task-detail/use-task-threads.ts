import { useMemo, useState } from "react"
import { useConvexAuth } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { quoteLines } from "@/lib/docs/mail"

export type TaskThread = FunctionReturnType<typeof api.docs.mail.queries.ofTask>[number]

/** The threads of a task that the reader may open, or undefined while they load. Asked for only when the task has some. */
export function useTaskThreads(taskId: Id<"tasks">, hasThreads: boolean): TaskThread[] | undefined {
  const { isAuthenticated } = useConvexAuth()
  return useOptionalQuery(api.docs.mail.queries.ofTask, isAuthenticated && hasThreads ? { taskId } : "skip").data
}

/** The threads with the newest email first, as in a mailbox. They keep their places when an email comes in; a new thread goes below. */
export function useInOrder(threads: readonly TaskThread[]): TaskThread[] {
  const [order, setOrder] = useState<readonly string[]>([])
  const added = threads.filter(({ docId }) => !order.includes(docId)).sort((a, b) => b.lastAt - a.lastAt)
  if (added.length > 0) setOrder([...order, ...added.map(({ docId }) => docId)])
  return useMemo(() => order.flatMap((docId) => threads.find((thread) => thread.docId === docId) ?? []), [order, threads])
}

/** What a closed thread says: the words the task is about, else the start of its email; and when that came, if not last. */
export function lineOf({ quote, focus, snippet, lastAt }: TaskThread): { line: string; lineAt: number | null } {
  return {
    line: quote?.split("\n").find((line) => quoteLines(line).length > 0)?.trim() ?? focus?.snippet ?? snippet,
    lineAt: focus && focus.at !== lastAt ? focus.at : null,
  }
}
