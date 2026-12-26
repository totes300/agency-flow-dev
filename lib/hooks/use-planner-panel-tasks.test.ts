import { expect, it } from "vitest"
import type { TaskPlanStats } from "@/convex/planner"
import type { TaskRowDTO } from "@/convex/tasks/read"
import { buildPanelItems } from "./use-planner-panel-tasks"

type Refs = Parameters<typeof buildPanelItems>[1]

const row = (fields: object) =>
  ({
    projectId: null,
    clientId: null,
    workCategoryId: null,
    statusId: "s1",
    statusCategory: "started",
    dueDate: null,
    estimateMinutes: null,
    createdAt: 1,
    ...fields,
  }) as unknown as TaskRowDTO

const refs = {
  projects: [{ _id: "p1", name: "Website" }],
  clients: [{ _id: "c1", name: "Arlow", color: "teal" }],
  workCategories: [{ _id: "w1", name: "Design", color: "pink" }],
  statuses: [{ _id: "s1", name: "In progress", color: "amber", icon: { kind: "pie", fill: 0.5 }, category: "started" }],
} as unknown as Refs

it("resolves names, colours, the status and the planned hours, newest first", () => {
  const stats = [
    { taskId: "t1", plannedDays: 3, segmentCount: 2, plannedMinutes: 480, piecesWithoutHours: 0 },
  ] as unknown as TaskPlanStats[]
  const items = buildPanelItems(
    [row({ _id: "t1", projectId: "p1", clientId: "c1", workCategoryId: "w1" }), row({ _id: "t2", statusId: "gone", createdAt: 2 })],
    refs,
    stats,
  )
  expect(items.map((item) => item._id)).toEqual(["t2", "t1"])
  expect(items[1]).toMatchObject({
    clientName: "Arlow",
    clientColor: "teal",
    categoryName: "Design",
    status: { _id: "s1", name: "In progress", color: "amber", icon: { kind: "pie", fill: 0.5 } },
    plannedMinutes: 480,
    segmentCount: 2,
  })
  expect(items[0]).toMatchObject({ clientColor: null, status: null, plannedMinutes: 0, segmentCount: 0 })
})
