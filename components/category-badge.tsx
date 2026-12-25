import { Tag } from "@/components/ui/tag"

/** A work category as a `Tag`. Used in task lists, time entries, project views and settings. */
export function CategoryBadge({ name, color, className }: { name: string; color: string; className?: string }) {
  return (
    <Tag hue={color} className={className}>
      {name}
    </Tag>
  )
}
