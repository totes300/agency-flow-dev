import type { ComponentProps } from "react"
import { EmptyState } from "@/components/empty-state"

/** A billing page with nothing to show: the empty state on the page's own sheet. */
export function BillingEmptyPage(props: Omit<ComponentProps<typeof EmptyState>, "className">) {
  return (
    <div data-full-bleed className="flex flex-1 border-t border-border-subtle">
      <EmptyState {...props} />
    </div>
  )
}
