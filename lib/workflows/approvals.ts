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

export const isOverdue = ({ createdAt }: Pick<Approval, "createdAt">, now: number): boolean => now - createdAt >= OVERDUE_MS

/** “3 emails wait”, to go on with “for an OK”. */
export const waitingEmailsWords = (count: number): string =>
  count >= ASKING_COUNT_MAX ? `${ASKING_COUNT_MAX} emails or more wait` : `${plural(count, "email")} ${count === 1 ? "waits" : "wait"}`
