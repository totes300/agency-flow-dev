import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { TaskPanelItem } from "@/lib/planner"

/** A Tuesday, as in the prototype. */
export const TODAY = "2026-12-29"

export function panelTask(id: string, fields: Partial<TaskPanelItem> = {}): TaskPanelItem {
  return {
    _id: id as Id<"tasks">,
    title: `Task ${id}`,
    projectId: null,
    projectName: null,
    clientId: null,
    clientName: null,
    clientColor: null,
    categoryId: null,
    categoryName: null,
    categoryColor: null,
    statusCategory: "unstarted",
    status: { _id: "s1" as Id<"statuses">, name: "Next up", color: "blue", icon: { kind: "ring" } },
    dueDate: null,
    estimateMinutes: null,
    plannedDays: 0,
    plannedMinutes: 0,
    segmentCount: 0,
    createdAt: Date.UTC(2026, 11, 20, 17),
    ...fields,
  }
}

export function timeOff(id: string, fields: Partial<VisibleTimeOff> = {}): VisibleTimeOff {
  return {
    _id: id as Id<"timeOff">,
    userId: "lili" as Id<"users">,
    kind: "vacation",
    name: null,
    startDate: "2027-01-04",
    endDate: "2027-01-08",
    mine: false,
    canEdit: true,
    ...fields,
  }
}
