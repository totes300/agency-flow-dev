import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { plural } from "@/convex/workflows/model"

/** An email that waits for somebody's OK. */
export type Approval = FunctionReturnType<typeof api.workflowMessages.listAsking>["page"][number]

/** The server counts no further. */
export const ASKING_COUNT_MAX = 100
const OVERDUE_MS = 24 * 60 * 60_000

/** One email with the words it has now. New words make a new key, so what was chosen before is not chosen any more. */
export const wordsKey = ({ _id, revision }: Pick<Approval, "_id" | "revision">): string => `${_id}:${revision}`

/** Why none of them can be sent, when that is the same for all: said once, not on each. */
export const sharedBlock = (approvals: readonly Pick<Approval, "blocked">[]): string | null =>
  approvals.length > 1 && approvals.every(({ blocked }) => blocked === approvals[0].blocked) ? approvals[0].blocked : null

export const isOverdue = ({ createdAt }: Pick<Approval, "createdAt">, now: number): boolean => now - createdAt >= OVERDUE_MS

/** “3 emails wait”, to go on with “for an OK”. */
export const waitingEmailsWords = (count: number): string =>
  count >= ASKING_COUNT_MAX ? `${ASKING_COUNT_MAX} emails or more wait` : `${plural(count, "email")} ${count === 1 ? "waits" : "wait"}`

/** What Undo did: some may have left before it. */
export function takenBackWords(taken: number, count: number): string {
  if (taken === 0) return count === 1 ? "Too late, it had already left." : "Too late, they had already left."
  if (taken < count) return `${taken} of ${count} taken back, the others had already left.`
  return count === 1 ? "Not sent. It waits for an OK again." : "Not sent. They wait for an OK again."
}
