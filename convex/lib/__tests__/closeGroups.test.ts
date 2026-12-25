import { describe, it, expect } from "vitest";
import { compareCloseRows } from "../closeGroups";

function row(over: Partial<{ _id: string; date: string; skipped: boolean }> = {}) {
  return { _id: "e_1", date: "2026-06-10", skipped: false, ...over };
}

describe("compareCloseRows", () => {
  it("orders in-scope chronologically, skipped last, id as tiebreaker", () => {
    const rows = [
      row({ _id: "e_4", date: "2026-06-02", skipped: true }),
      row({ _id: "e_2", date: "2026-06-20" }),
      row({ _id: "e_3", date: "2026-06-05" }),
      row({ _id: "e_1", date: "2026-06-05" }),
    ];
    expect(rows.sort(compareCloseRows).map((r) => r._id)).toEqual([
      "e_1",
      "e_3",
      "e_2",
      "e_4",
    ]);
  });
});
