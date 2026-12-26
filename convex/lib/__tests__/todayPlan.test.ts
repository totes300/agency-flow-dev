import { describe, expect, it } from "vitest";
import type { Id } from "../../_generated/dataModel";
import {
  CARRIED_WINDOW_DAYS,
  addDaysToDateString,
  putsOnToday,
  segmentCoversDate,
  todayEntries,
  type TodayPiece,
} from "../todayPlan";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const TODAY = "2026-07-06";

// ─── addDaysToDateString ──────────────────────────────────────────────────────

describe("addDaysToDateString", () => {
  it("adds and subtracts days", () => {
    expect(addDaysToDateString("2026-07-06", 1)).toBe("2026-07-07");
    expect(addDaysToDateString("2026-07-06", -1)).toBe("2026-07-05");
  });

  it("crosses month and year boundaries", () => {
    expect(addDaysToDateString("2026-07-31", 1)).toBe("2026-08-01");
    expect(addDaysToDateString("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDaysToDateString("2026-03-01", -1)).toBe("2026-02-28");
  });
});

// ─── segmentCoversDate ────────────────────────────────────────────────────────

describe("segmentCoversDate", () => {
  const seg = { startDate: "2026-07-04", endDate: "2026-07-08" };

  it("covers first, middle, and last day inclusively", () => {
    expect(segmentCoversDate(seg, "2026-07-04")).toBe(true);
    expect(segmentCoversDate(seg, "2026-07-06")).toBe(true);
    expect(segmentCoversDate(seg, "2026-07-08")).toBe(true);
  });

  it("does not cover dates outside the range", () => {
    expect(segmentCoversDate(seg, "2026-07-03")).toBe(false);
    expect(segmentCoversDate(seg, "2026-07-09")).toBe(false);
  });

  it("covers a single-day segment on exactly that day", () => {
    const single = { startDate: "2026-07-06", endDate: "2026-07-06" };
    expect(segmentCoversDate(single, "2026-07-06")).toBe(true);
    expect(segmentCoversDate(single, "2026-07-05")).toBe(false);
    expect(segmentCoversDate(single, "2026-07-07")).toBe(false);
  });
});

// ─── The list of today ────────────────────────────────────────────────────────

const day = (offset: number) => addDaysToDateString(TODAY, offset);

describe("putsOnToday", () => {
  const on = (from: number, to: number) => putsOnToday({ startDate: day(from), endDate: day(to) }, TODAY);

  it("a piece on today, or ended in the last 14 days", () => {
    expect(on(0, 0)).toBe(true);
    expect(on(-3, 2)).toBe(true);
    expect(on(-1, -1)).toBe(true);
    expect(on(-20, -CARRIED_WINDOW_DAYS)).toBe(true);
    expect(on(-20, -CARRIED_WINDOW_DAYS - 1)).toBe(false);
    expect(on(1, 3)).toBe(false);
  });
});

describe("todayEntries", () => {
  let made = 0;
  const piece = (task: string, from: number, to: number, todaySortKey?: string): TodayPiece & { n: number } => {
    made += 1;
    return { taskId: task as Id<"tasks">, startDate: day(from), endDate: day(to), createdAt: made, _creationTime: made, todaySortKey, n: made };
  };
  const list = (...pieces: TodayPiece[]) => todayEntries(pieces, TODAY).map((e) => [e.taskId, e.from]);

  it("is one list: the person's order first, then what was planned first", () => {
    expect(list(piece("a", 0, 0), piece("b", -1, -1), piece("c", 0, 2, "a1"), piece("d", -2, -2, "a0"))).toEqual([
      ["d", day(-2)], ["c", null], ["a", null], ["b", day(-1)],
    ]);
  });

  it("a task planned for today did not move along; otherwise the latest day counts", () => {
    expect(list(piece("a", -3, -3), piece("a", 0, 0))).toEqual([["a", null]]);
    expect(list(piece("a", -5, -4), piece("a", -2, -2), piece("a", -9, -9))).toEqual([["a", day(-2)]]);
  });

  it("leaves out what is only planned later or too long ago", () => {
    expect(list(piece("a", 1, 4), piece("b", -30, -15))).toEqual([]);
  });

  it("hands over the pieces that put the task on the list", () => {
    const today = piece("a", 0, 1);
    const [entry] = todayEntries([piece("a", -3, -3), today], TODAY);
    expect(entry.pieces).toEqual([today]);
  });
});
