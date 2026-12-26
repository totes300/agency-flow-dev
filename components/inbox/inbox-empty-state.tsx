import { ArchiveIcon, CircleCheckIcon, InboxIcon } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"

export function InboxEmptyState({
  view = "inbox",
  onShowAll,
}: {
  view?: "inbox" | "archived" | "needs"
  /** While only unread ones are shown: the rest may be there. */
  onShowAll?: () => void
}) {
  if (view === "needs") {
    return (
      <EmptyState
        icon={CircleCheckIcon}
        title="Nothing needs you"
        description="Questions from agents, work ready for review, and work they could not finish will show up here."
      />
    )
  }
  if (view === "archived") {
    return (
      <EmptyState
        icon={ArchiveIcon}
        title="Nothing archived"
        description="Notifications you archive will be kept here."
      />
    )
  }
  if (onShowAll) {
    return (
      <EmptyState
        icon={InboxIcon}
        title="Nothing unread"
        action={
          <Button variant="outline" size="sm" onClick={onShowAll}>
            Show all
          </Button>
        }
      />
    )
  }
  return (
    <EmptyState
      icon={InboxIcon}
      title="You're all caught up"
      description="Mentions, assignments, and comments on your tasks will show up here."
    />
  )
}
