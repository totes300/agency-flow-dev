import { Dot } from "@/components/ui/dot"
import { cn } from "@/lib/utils"

/** A retainer's on/off state as quiet text with a dot: it sits next to a title, where a tag would shout. */
export function RetainerStatusBadge({ status, className }: { status: string; className?: string }) {
  const active = status === "active"
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        active ? "text-success" : "text-muted-foreground",
        className
      )}
    >
      <Dot size="sm" tone={active ? "success" : "neutral"} />
      {active ? "Active" : "Inactive"}
    </span>
  )
}
