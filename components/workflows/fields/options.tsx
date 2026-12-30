import type { StatusTarget } from "@/convex/workflows/model"
import type { ChoiceField } from "@/convex/workflows/model"
import { CATEGORY_LABELS, PRIORITY_LABELS, prioritySortRank, PRIORITY_VALUES, TASK_CATEGORIES } from "@/convex/tasks/model"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { StatusIcon } from "@/components/icons/status-icon"
import { UserAvatar } from "@/components/user-avatar"
import { Dot } from "@/components/ui/dot"
import type { PickerGroup, PickerOption } from "@/components/workflows/fields/multi-picker"
import type { WorkspaceRefs } from "@/lib/workflows/names"

/** The values of the pickers. Archived records are left out: nothing new should point at them. */

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
const active = <T extends { archived: boolean }>(rows: readonly T[]) => rows.filter((row) => !row.archived)
const named = (rows: readonly { _id: string; name: string }[]): PickerOption[] => [...rows].sort(byName).map((row) => ({ value: row._id, label: row.name }))

export const activeStatuses = (refs: WorkspaceRefs) => active(refs.statuses)

const statusOption = (status: WorkspaceRefs["statuses"][number]): PickerOption => ({
  value: status._id,
  label: status.name,
  icon: <StatusIcon icon={status.icon} color={status.color} />,
})

const OPTIONS: Record<ChoiceField, (refs: WorkspaceRefs) => PickerOption[]> = {
  status: (refs) => activeStatuses(refs).map(statusOption),
  category: () => TASK_CATEGORIES.map((category) => ({ value: category, label: CATEGORY_LABELS[category] })),
  priority: () =>
    [...PRIORITY_VALUES]
      .sort((a, b) => prioritySortRank(a) - prioritySortRank(b))
      .map((priority) => ({ value: String(priority), label: PRIORITY_LABELS[priority], icon: <PriorityIcon priority={priority} label={false} /> })),
  project: (refs) => named(active(refs.projects)),
  client: (refs) => named(active(refs.clients)),
  assignee: (refs) =>
    [...refs.members].sort(byName).map((member) => ({
      value: member._id,
      label: member.name,
      icon: <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} isAgent={member.isAgent} />,
    })),
  label: (refs) => active(refs.labels).map((label) => ({ value: label._id, label: label.name, icon: <Dot hue={label.color} /> })),
}

export const choiceOptions = (field: ChoiceField, refs: WorkspaceRefs): PickerGroup[] => [{ options: OPTIONS[field](refs) }]

// ─── Statuses to listen to: one, or a whole category ─────────────────────────

export const targetValue = (target: StatusTarget): string => (target.kind === "status" ? target.statusId : target.category)

export const targetGroups = (refs: WorkspaceRefs, categories: readonly (typeof TASK_CATEGORIES)[number][] = TASK_CATEGORIES): PickerGroup[] =>
  categories.map((category) => ({
    heading: CATEGORY_LABELS[category],
    options: [
      { value: category, label: `Any ${CATEGORY_LABELS[category].toLowerCase()} status` },
      ...activeStatuses(refs).filter((status) => status.category === category).map(statusOption),
    ],
  }))

/** Picked values back as targets. One that is gone keeps what was stored. */
export function toTargets(values: readonly string[], refs: WorkspaceRefs, stored: readonly StatusTarget[]): StatusTarget[] {
  return values.flatMap((value): StatusTarget[] => {
    const category = TASK_CATEGORIES.find((c) => c === value)
    if (category) return [{ kind: "category", category }]
    const status = refs.statuses.find((s) => s._id === value)
    if (status) return [{ kind: "status", statusId: status._id }]
    return stored.filter((target) => targetValue(target) === value)
  })
}
