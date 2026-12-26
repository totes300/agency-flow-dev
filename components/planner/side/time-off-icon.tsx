import { CalendarIcon, ThermometerIcon, TreePalmIcon, type LucideIcon } from "lucide-react"
import type { VisibleTimeOffKind } from "@/convex/lib/timeOffVisibility"

const ICONS: Record<VisibleTimeOffKind, LucideIcon> = {
  vacation: TreePalmIcon,
  sick: ThermometerIcon,
  other: CalendarIcon,
  holiday: CalendarIcon,
  // Somebody who may not know the kind must not see it in the icon either.
  off: CalendarIcon,
}

/** Decorative: its name (`timeOffLabel`) stands next to it. */
export function TimeOffIcon({ kind, className }: { kind: VisibleTimeOffKind; className?: string }) {
  const Icon = ICONS[kind]
  return <Icon aria-hidden className={className} />
}
