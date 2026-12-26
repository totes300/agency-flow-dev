import { describe, expect, it } from "vitest";
import type { Id } from "../../_generated/dataModel";
import {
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
  const bar = (from: number, to: number, offOn?: number) =>
    putsOnToday({ startDate: day(from), endDate: day(to), offOn: offOn === undefined ? undefined : day(offOn) }, TODAY);
  const mark = (from: number, offOn?: number) =>
    putsOnToday({ startDate: day(from), endDate: day(from), mark: true, offOn: offOn === undefined ? undefined : day(offOn) }, TODAY);

  it("a planned bar is on from its first day and stays on after its last, however long ago", () => {
    expect(bar(0, 0)).toBe(true);
    expect(bar(-3, 2)).toBe(true);
    expect(bar(-1, -1)).toBe(true);
    expect(bar(-90, -60)).toBe(true);
    expect(bar(1, 3)).toBe(false);
  });

  it("taken off during its days it is back on the next one; taken off at its end it is off for good", () => {
    expect(bar(-2, 2, 0)).toBe(false);
    expect(bar(-2, 2, -1)).toBe(true);
    expect(bar(-2, 0, 0)).toBe(false);
    expect(bar(-3, -1, -1)).toBe(false);
    expect(bar(-9, -5, -2)).toBe(false);
    // Taken off on one of its days, then its last days passed: it had come back.
    expect(bar(-9, -5, -7)).toBe(true);
  });

  it("a mark is on until it is taken off, whatever the date", () => {
    expect(mark(0)).toBe(true);
    expect(mark(-40)).toBe(true);
    // Put on by somebody whose day is ahead.
    expect(mark(1)).toBe(true);
    expect(mark(-3, -3)).toBe(false);
    expect(mark(0, 0)).toBe(false);
  });
});

describe("todayEntries", () => {
  let made = 0;
  const piece = (task: string, from: number, to: number, todaySortKey?: string): TodayPiece & { n: number } => {
    made += 1;
    return { taskId: task as Id<"tasks">, startDate: day(from), endDate: day(to), createdAt: made, _creationTime: made, todaySortKey, n: made };
  };
  const list = (...pieces: TodayPiece[]) => todayEntries(pieces, TODAY).map((e) => [e.taskId, e.since]);

  it("is one list: the person's order first, then what was put on first", () => {
    expect(list(piece("a", 0, 0), piece("b", -1, -1), piece("c", 0, 2, "a1"), piece("d", -2, -2, "a0"))).toEqual([
      ["d", day(-2)], ["c", TODAY], ["a", TODAY], ["b", day(-1)],
    ]);
  });

  it("a task is on it once, since its earliest day", () => {
    expect(list(piece("a", -5, -4), piece("a", 0, 0), piece("a", -9, -9))).toEqual([["a", day(-9)]]);
  });

  it("leaves out what is only planned later or was taken off", () => {
    expect(list(piece("a", 1, 4), { ...piece("b", -3, -1), offOn: TODAY })).toEqual([]);
  });

  it("hands over the pieces that put the task on the list, oldest first", () => {
    const [old, now] = [piece("a", -3, -3), piece("a", 0, 1)];
    const [entry] = todayEntries([now, piece("a", 2, 2), old], TODAY);
    expect(entry.pieces).toEqual([old, now]);
  });
});
