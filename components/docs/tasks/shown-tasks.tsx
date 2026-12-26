"use client"

import { useMemo, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocTasksContext, useDocTasks } from "@/components/docs/tasks/doc-tasks"
import { tasksIn } from "@/components/docs/tasks/drafts"
import { docSchema } from "@/lib/docs/schema"

/** The tasks of a text that is shown and not edited: a call summary, an earlier version. They need not be on the page itself. */
export function ShownTasks({ docId, content, readOnly = false, children }: { docId: Id<"docs">; content: string; readOnly?: boolean; children: ReactNode }) {
  const outer = useDocTasks()
  const taskIds = useMemo(() => {
    try {
      const { lines, tags } = tasksIn(docSchema().nodeFromJSON(JSON.parse(content)))
      return [...lines, ...tags]
    } catch {
      return [] // DocContent says that the text cannot be shown.
    }
  }, [content])
  const answer = useQuery(api.docs.tasks.lines, taskIds.length > 0 ? { docId, taskIds } : "skip")
  const value = useMemo(() => {
    const byId = new Map((answer ?? []).map((t) => [t.id, t]))
    return { ...outer, readOnly, taskOf: (id: string) => byId.get(id) ?? outer.taskOf(id) }
  }, [outer, answer, readOnly])
  return <DocTasksContext.Provider value={value}>{children}</DocTasksContext.Provider>
}
