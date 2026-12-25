import { describe, it, expect } from "vitest"
import { applyFacetFilters, deriveFacetOptions } from "@/lib/facet-filter"
import {
  parseTimeEntryFilters,
  serializeTimeEntryFilters,
  TIME_ENTRY_FACET_FIELDS as FIELDS,
  type FilterableTimeEntry,
  type TimeEntrySelection,
} from "./time-entry-filters"

describe("serialize/parse round-trip", () => {
  it("round-trips a multi-facet selection", () => {
    const selection: TimeEntrySelection = {
      category: ["c1"],
      member: ["u1", "u2"],
      status: ["closed"],
    }
    const serialized = serializeTimeEntryFilters(selection)
    expect(serialized).toBe("member.any.u1,u2;category.is.c1;status.is.closed")
    expect(parseTimeEntryFilters(serialized!)).toEqual(selection)
  })

  it("serializes nothing when no value is selected", () => {
    expect(serializeTimeEntryFilters({})).toBeUndefined()
    expect(serializeTimeEntryFilters({ member: [] })).toBeUndefined()
  })

  it("skips malformed, unknown and retired segments instead of throwing", () => {
    expect(
      parseTimeEntryFilters(
        "garbage;member.is;member.bogusop.u1;dueDate.is.x;category.not.c1;status.is.open",
      ),
    ).toEqual({ status: ["open"] })
  })

  it("parses null and empty to an empty selection", () => {
    expect(parseTimeEntryFilters(null)).toEqual({})
    expect(parseTimeEntryFilters("")).toEqual({})
  })
})

function entry(
  overrides: Partial<FilterableTimeEntry> & { userId: string },
): FilterableTimeEntry {
  return { isBillable: true, closeStatus: undefined, userName: overrides.userId, ...overrides }
}

const rows: FilterableTimeEntry[] = [
  // open, member u1, category c1
  entry({ userId: "u1", workCategoryId: "c1", workCategoryName: "Design" }),
  // draft (close with a draft invoice), member u2, category c2
  entry({ userId: "u2", workCategoryId: "c2", workCategoryName: "Copy", closeStatus: "draft" }),
  // closed (final close), member u1, no category
  entry({ userId: "u1", closeStatus: "final" }),
  // non-billable, member u2, category c1
  entry({ userId: "u2", workCategoryId: "c1", workCategoryName: "Design", isBillable: false }),
]

describe("time entry facets", () => {
  it("keeps every entry with nothing selected", () => {
    expect(applyFacetFilters(rows, FIELDS, {})).toHaveLength(4)
    expect(applyFacetFilters(rows, FIELDS, { member: [] })).toHaveLength(4)
  })

  it("filters by member", () => {
    const out = applyFacetFilters(rows, FIELDS, { member: ["u1"] })
    expect(out).toHaveLength(2)
    expect(out.every((e) => e.userId === "u1")).toBe(true)
  })

  it("status matches the entryStatus vocabulary", () => {
    expect(applyFacetFilters(rows, FIELDS, { status: ["open"] })).toEqual([rows[0]])
    expect(applyFacetFilters(rows, FIELDS, { status: ["draft", "closed"] })).toHaveLength(2)
    expect(applyFacetFilters(rows, FIELDS, { status: ["non_billable"] })).toEqual([rows[3]])
  })

  it("a category misses entries without one, which have their own value", () => {
    expect(applyFacetFilters(rows, FIELDS, { category: ["c1"] })).toHaveLength(2)
    expect(applyFacetFilters(rows, FIELDS, { category: ["none"] })).toEqual([rows[2]])
  })

  it("facets AND together", () => {
    expect(
      applyFacetFilters(rows, FIELDS, { member: ["u2"], status: ["non_billable"] }),
    ).toEqual([rows[3]])
  })

  it("offers only values the other filters leave, in status order, with counts", () => {
    expect(
      deriveFacetOptions(rows, FIELDS, { member: ["u1"] }, "status").map((o) => [o.label, o.count]),
    ).toEqual([["Open", 1], ["Closed", 1]])
  })
})
