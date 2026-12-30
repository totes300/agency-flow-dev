import { describe, expect, it } from "vitest"
import { DEFAULT_VISIBLE_PROPERTIES, SYSTEM_VIEWS, type TaskViewSpec } from "@/convex/tasks/model"
import {
  COLUMNS,
  boardProperties,
  compactTemplateFor,
  fitCompactColumns,
  gridTemplateFor,
  listColumns,
  tableMinWidthFor,
  type ColumnKey,
} from "@/components/task-view/column-rules"

type Spec = Pick<TaskViewSpec, "visibleProperties" | "groupBy">
const spec = (groupBy: TaskViewSpec["groupBy"], visibleProperties = DEFAULT_VISIBLE_PROPERTIES): Spec => ({
  groupBy,
  visibleProperties,
})
const without = (...hidden: string[]) => DEFAULT_VISIBLE_PROPERTIES.filter((p) => !hidden.includes(p))

const DEFAULT_COLUMNS: ColumnKey[] = ["today", "status", "title", "place", "due", "priority", "assignee", "time"]

describe("column registry (§6.3)", () => {
  it("has every column once, in display order", () => {
    expect(COLUMNS.map((c) => c.key)).toEqual([
      "today", "id", "status", "title", "place", "labels", "due", "priority", "assignee", "estimate", "time", "created", "activity",
    ])
  })

  it("default columns (no ID, labels, estimate, created, activity)", () => {
    expect(listColumns(spec("none"))).toEqual(DEFAULT_COLUMNS)
  })
})

describe("which columns show", () => {
  it("grouped by status, the status button stays; only hiding Status removes it", () => {
    expect(listColumns(spec("status"))).toEqual(DEFAULT_COLUMNS)
    expect(listColumns(spec("status", without("status")))).not.toContain("status")
  })

  it("client and category share a column, which goes when neither has something to say", () => {
    expect(listColumns(spec("client"))).toContain("place")
    expect(listColumns(spec("workCategory"))).toContain("place")
    expect(listColumns(spec("none", without("client")))).toContain("place")
    expect(listColumns(spec("none", without("category")))).toContain("place")
    expect(listColumns(spec("none", without("client", "category")))).not.toContain("place")
    expect(listColumns(spec("client", without("category")))).not.toContain("place")
    expect(listColumns(spec("none", without("category")), { projectScoped: true })).not.toContain("place")
  })

  it("the grouped property is not repeated in the rows", () => {
    expect(listColumns(spec("assignee"))).not.toContain("assignee")
    expect(listColumns(spec("priority"))).not.toContain("priority")
    const withLabels = [...DEFAULT_VISIBLE_PROPERTIES, "labels" as const]
    expect(listColumns(spec("label", withLabels))).not.toContain("labels")
    expect(listColumns(spec("none", withLabels))).toContain("labels")
  })

  it("title and the star are always shown, even when not listed", () => {
    expect(listColumns(spec("none", []))).toEqual(["today", "title"])
  })

  it("statusIcon, which older saved views hold, has no effect", () => {
    expect(listColumns(spec("none", ["statusIcon", "title"]))).toEqual(["today", "title"])
  })

  it("no task ID unless the view turns it on", () => {
    expect(listColumns(spec("status"))).not.toContain("id")
    expect(listColumns(spec("none", ["id", "title"]))).toEqual(["today", "id", "title"])
  })

  it("My Tasks Assigned hides the Assignee column (§11.2)", () => {
    expect(listColumns(SYSTEM_VIEWS.myTasks.assigned.spec)).not.toContain("assignee")
  })
})

describe("what a board card shows", () => {
  it("keeps client and category apart, without what the column header or the project says", () => {
    const shown = boardProperties(spec("status"))
    expect([shown.has("client"), shown.has("category"), shown.has("status")]).toEqual([true, true, false])
    expect(boardProperties(spec("client")).has("client")).toBe(false)
    expect(boardProperties(spec("status"), { projectScoped: true }).has("client")).toBe(false)
  })

  it("leaves out what only a list has room for", () => {
    expect([...boardProperties(spec("none", ["id", "title", "created", "activity"]))]).toEqual(["title"])
  })
})

describe("grid template", () => {
  it("the client column takes what the full title leaves", () => {
    // 24 + 480 + 76, three gaps of 12, inset and padding 40 + 16
    expect(gridTemplateFor(["today", "title", "place", "time"])).toBe(
      "24px minmax(232px,480px) clamp(112px,100cqw - 672px,180px) 76px",
    )
  })

  it("fluid: only the title takes the spare width", () => {
    expect(gridTemplateFor(["title", "time"], { fluid: true })).toBe("minmax(232px,1fr) 76px")
  })

  it("no column grows without a limit, so rows stay short on wide screens", () => {
    expect(gridTemplateFor(COLUMNS.map((c) => c.key))).not.toContain("fr")
  })

  it("min width = track minimums + 12px gaps + row inset and padding", () => {
    expect(tableMinWidthFor(["priority", "title", "time"])).toBe(20 + 232 + 76 + 24 + 56)
  })

  it("the default columns fit a 1024px screen beside the sidebar", () => {
    expect(tableMinWidthFor(DEFAULT_COLUMNS)).toBeLessThanOrEqual(760)
  })
})

describe("compact list", () => {
  const at = (width: number) => fitCompactColumns(DEFAULT_COLUMNS, width)

  it("names the client beside the title while that is wide enough", () => {
    expect(at(740)).toEqual({ keys: ["today", "status", "title", "due", "priority", "assignee", "time"], details: true })
    expect(at(640).details).toBe(false)
  })

  it("gives up priority and assignee first, then the due date, then the time", () => {
    expect(at(600).keys).toEqual(["today", "status", "title", "due", "assignee", "time"])
    expect(at(504).keys).toEqual(["today", "status", "title", "due", "time"])
    expect(at(440).keys).toEqual(["today", "status", "title", "time"])
    expect(at(359).keys).toEqual(["today", "status", "title"])
  })

  it("does not bring back columns the view hides", () => {
    expect(fitCompactColumns(["title", "place"], 900).keys).toEqual(["title"])
  })

  it("one track per compact column", () => {
    expect(compactTemplateFor(["status", "title", "time"])).toBe("20px minmax(0,1fr) 76px")
  })
})
