"use client"

import { AlertTriangleIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { pluralize } from "@/lib/format"

/**
 * Rendered when the current filter hides some rows of an active selection.
 *
 * The Time tab preserves selection across filter changes (Linear/Notion
 * pattern) so a user who selects 20 rows, narrows the date range, then
 * clicks a bulk action doesn't get a surprising "3 entries invoiced"
 * result when they thought they'd picked 20. This banner makes the otherwise
 * invisible state visible.
 */
export function ProjectTimeHiddenSelectionBanner({
  hiddenCount,
  totalCount,
  onClearSelection,
}: {
  hiddenCount: number
  totalCount: number
  onClearSelection: () => void
}) {
  if (hiddenCount === 0) return null

  return (
    <Alert variant="warning" role="status" aria-live="polite">
      <AlertTriangleIcon aria-hidden />
      <AlertDescription>
        <span className="font-medium tabular-nums">{hiddenCount}</span> of{" "}
        <span className="font-medium tabular-nums">{totalCount}</span>{" "}
        {pluralize(totalCount, "selected entry is", "selected entries are")}{" "}
        hidden by the current filter. Bulk actions will still apply to the full
        selection.
      </AlertDescription>
      <AlertAction>
        <Button type="button" size="sm" variant="ghost" onClick={onClearSelection}>
          Clear selection
        </Button>
      </AlertAction>
    </Alert>
  )
}
