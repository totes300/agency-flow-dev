import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { SubjectKind } from "@/convex/workflows/model"

export type WorkspaceRefs = FunctionReturnType<typeof api.workspaceRefs.get>

/** What the ids in a workflow are called, and what it is about: “assignees” are other people for a task than for somebody's day. */
export type Names = Record<"status" | "person" | "project" | "client" | "label", (id: string) => string> & { kind: SubjectKind }

const GONE = "something deleted"

export function namesOf(refs: WorkspaceRefs, kind: SubjectKind = "task"): Names {
  const lookup = (rows: readonly { _id: string; name: string }[]) => {
    const names = new Map(rows.map((row) => [row._id, row.name]))
    return (id: string) => names.get(id) ?? GONE
  }
  return {
    kind,
    status: lookup(refs.statuses),
    person: lookup(refs.members),
    project: lookup(refs.projects),
    client: lookup(refs.clients),
    label: lookup(refs.labels),
  }
}
