"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { formatCurrency, formatHoursShort } from "@/lib/format"
import { BanIcon, DollarSignIcon, XIcon } from "lucide-react"
import type { TimeEntryRow } from "@/components/projects/project-time-table"
import { Spinner } from "@/components/ui/spinner"

/**
 * Renders when one or more time entries are selected. Operates on the full
 * selection — visible rows merged with filter-hidden rows stashed in the
 * parent — so bulk actions honor the user's original intent even across
 * filter changes. Filter-hidden state is surfaced separately by
 * `<ProjectTimeHiddenSelectionBanner>`; this bar just shows totals + actions.
 */
export function ProjectTimeSelectionToolbar({
  selectedEntries,
  currency,
  onDeselectAll,
}: {
  selectedEntries: TimeEntryRow[]
  currency: string
  onDeselectAll: () => void
}) {
  const updateEntry = useMutation(api.timeEntries.update)
  const [bulkInFlight, setBulkInFlight] = useState<"billable" | "non_billable" | null>(
    null,
  )

  const count = selectedEntries.length
  const totalMinutes = selectedEntries.reduce((sum, e) => sum + e.durationMinutes, 0)
  const totalAmount = selectedEntries.reduce((sum, e) => sum + (e.amount ?? 0), 0)

  // Bulk button visibility: only show when there's something to flip, and
  // skip close-locked rows (the backend rejects them). UI filters for
  // consistency so the count badge never promises a rejected action.
  const flippableToBillable = selectedEntries.filter(
    (e) => !e.isBillable && e.closeStatus === undefined,
  )
  const flippableToNonBillable = selectedEntries.filter(
    (e) => e.isBillable && e.closeStatus === undefined,
  )

  async function runBulk(
    target: boolean,
    which: "billable" | "non_billable",
    rows: TimeEntryRow[],
  ) {
    if (rows.length === 0 || bulkInFlight) return
    setBulkInFlight(which)
    const results = await Promise.allSettled(
      rows.map((e) => updateEntry({ id: e._id, isBillable: target })),
    )
    setBulkInFlight(null)
    const succeeded = results.filter((r) => r.status === "fulfilled").length
    const failed = results.length - succeeded
    if (failed === 0) {
      toast.success(
        `Marked ${succeeded} ${succeeded === 1 ? "entry" : "entries"} ${
          target ? "billable" : "non-billable"
        }`,
      )
    } else {
      const firstFailure = results.find((r) => r.status === "rejected") as
        | PromiseRejectedResult
        | undefined
      toastError(
        firstFailure?.reason,
        `${succeeded} of ${results.length} entries updated`,
      )
    }
  }

  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 20, opacity: 0 }}
          transition={{ duration: 0.15, ease: "easeOut" }}
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2"
        >
          <div className="flex items-center gap-2 rounded-xl border border-border surface-raised bg-background px-3 py-2 shadow-lg">
            <div className="flex items-center gap-2 pr-2">
              <span className="text-sm font-medium tabular-nums">
                {count} {count === 1 ? "entry" : "entries"} · {formatHoursShort(totalMinutes)}
              </span>
              <Button
                type="button"
                variant="quiet"
                size="icon-xs"
                aria-label="Clear selection"
                onClick={onDeselectAll}
              >
                <XIcon />
              </Button>
            </div>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <span className="px-1 text-sm tabular-nums text-muted-foreground">
              {formatCurrency(totalAmount, currency)}
            </span>

            {flippableToBillable.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => runBulk(true, "billable", flippableToBillable)}
                disabled={bulkInFlight !== null}
              >
                {bulkInFlight === "billable" ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <DollarSignIcon data-icon="inline-start" />
                )}
                Mark Billable
              </Button>
            )}
            {flippableToNonBillable.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  runBulk(false, "non_billable", flippableToNonBillable)
                }
                disabled={bulkInFlight !== null}
              >
                {bulkInFlight === "non_billable" ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <BanIcon data-icon="inline-start" />
                )}
                Mark non-billable
              </Button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
