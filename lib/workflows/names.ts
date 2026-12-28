import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"

export type WorkspaceRefs = FunctionReturnType<typeof api.workspaceRefs.get>

/** What the ids in a workflow are called. */
export type Names = Record<"status" | "person" | "project" | "client" | "label", (id: string) => string>

const GONE = "something deleted"

export function namesOf(refs: WorkspaceRefs): Names {
  const lookup = (rows: readonly { _id: string; name: string }[]) => {
    const names = new Map(rows.map((row) => [row._id, row.name]))
    return (id: string) => names.get(id) ?? GONE
  }
  return {
    status: lookup(refs.statuses),
    person: lookup(refs.members),
    project: lookup(refs.projects),
    client: lookup(refs.clients),
    label: lookup(refs.labels),
  }
}
