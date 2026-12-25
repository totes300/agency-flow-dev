import { toast } from "sonner"
import { extractErrorMessage } from "@/lib/toast-helpers"

/**
 * Adds sub-tasks by title. One that fails doesn't stop the others, and what
 * failed stays named in a toast that can try again, since the field it was
 * typed into is already empty.
 */
export async function createSubtasks(
  create: (title: string) => Promise<unknown>,
  titles: readonly string[],
  /** A single failure the caller may deal with itself: true = no toast. */
  onSingleFailure?: (title: string, reason: unknown) => boolean,
) {
  // Convex runs one client's mutations in the order they were sent, so a pasted list keeps its order.
  const results = await Promise.allSettled(titles.map(create))
  const failed = titles.filter((_, i) => results[i].status === "rejected")
  if (failed.length === 0) return
  const reason = results.find((r) => r.status === "rejected")?.reason
  if (failed.length === 1 && onSingleFailure?.(failed[0], reason)) return
  toast.error(
    failed.length === 1
      ? `“${failed[0]}” was not created`
      : `${failed.length} of ${titles.length} sub-tasks were not created`,
    {
      description: [
        extractErrorMessage(reason, "Something went wrong"),
        ...(failed.length > 1 ? [failed.join(", ")] : []),
      ].join(" · "),
      // The only copy of the titles: it waits for an answer.
      duration: Infinity,
      cancel: { label: "Dismiss", onClick: () => {} },
      action: { label: "Try again", onClick: () => void createSubtasks(create, failed, onSingleFailure) },
    },
  )
}
