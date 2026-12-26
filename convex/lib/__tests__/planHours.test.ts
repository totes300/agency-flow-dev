import { describe, expect, it } from "vitest";
import {
  cutPiece,
  dayLoads,
  defaultMinutes,
  eachDay,
  isToPlan,
  isWeekend,
  minutesLeft,
  minutesPerDay,
  minutesWithoutDay,
  plannedMinutes,
  takeDay,
  timeOffDays,
  vacationDays,
  workingDays,
  type PlanPiece,
  type TimeOffSpan,
} from "../planHours";
import { addDaysToDateString } from "../todayPlan";

// November 2026: the 2nd is a Monday.
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;
const piece = (from: number, to: number, minutes: number | null = null, userId = "dora"): PlanPiece => ({
  userId,
  startDate: nov(from),
  endDate: nov(to),
  minutes,
});
/** What is left of a range without `day`: the days before it and the days after it. */
const partsWithout = ({ startDate, endDate }: Pick<PlanPiece, "startDate" | "endDate">, day: string) => [
  ...(startDate < day ? [{ startDate, endDate: addDaysToDateString(day, -1) }] : []),
  ...(endDate > day ? [{ startDate: addDaysToDateString(day, 1), endDate }] : []),
];
const off = (from: number, to: number, userId: string | null = null, kind = userId ? "vacation" : "holiday") => ({
  userId,
  kind,
  startDate: nov(from),
  endDate: nov(to),
});
const NONE: TimeOffSpan[] = [];

describe("days", () => {
  it("lists a range with both ends, over a month and a clock change", () => {
    expect(eachDay("2026-10-24", "2026-10-26")).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
    expect(eachDay("2026-11-30", "2026-12-01")).toEqual(["2026-11-30", "2026-12-01"]);
    expect(eachDay(nov(3), nov(3))).toEqual([nov(3)]);
    expect([nov(6), nov(7), nov(8), nov(9)].map(isWeekend)).toEqual([false, true, true, false]);
  });

  it("puts hours on the days the person works", () => {
    // Thu to Tue: the weekend is out, and so are the holiday and the person's own day off.
    expect(workingDays(piece(5, 10), NONE)).toEqual([nov(5), nov(6), nov(9), nov(10)]);
    expect(workingDays(piece(5, 10), [off(6, 6), off(9, 9, "dora")])).toEqual([nov(5), nov(10)]);
    expect(workingDays(piece(5, 10), [off(9, 9, "bence")])).toHaveLength(4);
    // A table row has no `userId` for a holiday, a query answers null: both mean everyone.
    expect(workingDays(piece(5, 6), [{ startDate: nov(6), endDate: nov(6) }])).toEqual([nov(5)]);
  });

  it("work that sits only on days off stays there", () => {
    expect(workingDays(piece(7, 8), NONE)).toEqual([nov(7), nov(8)]);
    expect(workingDays(piece(2, 3), [off(1, 30, "dora")])).toEqual([nov(2), nov(3)]);
    // Fri (a holiday) to Sun: the weekday counts, the weekend does not.
    expect(workingDays(piece(6, 8), [off(6, 6)])).toEqual([nov(6)]);
  });

  it("adds a person's pieces up per day, and says what is over, off and free", () => {
    const pieces = [piece(2, 4, 720), piece(3, 3, 300), piece(5, 5), piece(2, 2, 480, "bence"), piece(7, 7, 60)];
    const loads = dayLoads("dora", pieces, [off(6, 6)], { startDate: nov(2), endDate: nov(8) });
    expect(loads.map((d) => d.minutes)).toEqual([240, 540, 240, 0, 0, 60, 0]);
    expect(loads.map((d) => d.over)).toEqual([false, true, false, false, false, false, false]);
    expect(loads.map((d) => d.dayOff)).toEqual([false, false, false, false, true, true, true]);
    expect(loads.map((d) => d.free)).toEqual([240, 0, 240, 480, 0, 0, 0]);
  });

  it("fractions do not make a full day over", () => {
    const thirds = Array.from({ length: 3 }, () => piece(2, 4, 481));
    expect(dayLoads("dora", thirds, NONE, piece(2, 2))[0]).toMatchObject({ over: true });
    expect(dayLoads("dora", [piece(2, 4, 1441)], NONE, piece(2, 2))[0]).toMatchObject({ over: false });
    expect(minutesPerDay(piece(2, 4, 100), NONE)).toBeCloseTo(33.333);
    expect(minutesPerDay(piece(2, 4), NONE)).toBe(0);
  });
});

describe("a task's plan", () => {
  it("planned, left, and what still has to be planned", () => {
    expect(plannedMinutes([{ minutes: 60 }, { minutes: null }, {}, { minutes: 30 }])).toBe(90);
    expect(minutesLeft(120, 90)).toBe(30);
    expect(minutesLeft(120, 200)).toBe(0);
    expect(minutesLeft(null, 90)).toBeNull();
    expect(minutesLeft(undefined, 0)).toBeNull();

    const task = { open: true, estimateMinutes: 120, plannedMinutes: 60, pieceCount: 1 };
    expect(isToPlan(task)).toBe(true);
    expect(isToPlan({ ...task, open: false })).toBe(false);
    expect(isToPlan({ ...task, plannedMinutes: 120 })).toBe(false);
    expect(isToPlan({ ...task, estimateMinutes: null })).toBe(false);
    expect(isToPlan({ ...task, estimateMinutes: null, pieceCount: 0 })).toBe(true);
  });

  it("a new piece takes what is left, else 2 hours a working day, within the bounds", () => {
    expect(defaultMinutes(piece(2, 2), NONE, 300)).toBe(300);
    expect(defaultMinutes(piece(5, 10), NONE, 0)).toBe(480);
    expect(defaultMinutes(piece(5, 10), [off(6, 6)], null)).toBe(360);
    expect(defaultMinutes(piece(2, 2), NONE, 5)).toBe(15);
    expect(defaultMinutes(piece(2, 2), NONE, 90.4)).toBe(90);
    expect(defaultMinutes(piece(2, 2), NONE, 6000)).toBe(1440);
  });
});

describe("time off", () => {
  it("counts weekdays, public holidays left out, a day once", () => {
    const timeOff = [off(5, 10, "dora"), off(10, 11, "dora"), off(6, 6), off(12, 12, "dora", "sick"), off(2, 4, "bence")];
    expect(timeOffDays(timeOff[0], timeOff)).toBe(3); // Thu, Mon, Tue
    expect(timeOffDays(timeOff[2], timeOff)).toBe(1);
    expect(vacationDays("dora", 2026, timeOff)).toBe(4);
    expect(vacationDays("bence", 2026, timeOff)).toBe(3);
    expect(vacationDays("dora", 2025, timeOff)).toBe(0);
  });

  it("a vacation over New Year counts in the year its days are in", () => {
    const timeOff = [
      { userId: "dora", kind: "vacation", startDate: "2026-12-28", endDate: "2027-01-05" },
      { userId: null, kind: "holiday", startDate: "2027-01-01", endDate: "2027-01-01" },
    ];
    expect(vacationDays("dora", 2026, timeOff)).toBe(4);
    expect(vacationDays("dora", 2027, timeOff)).toBe(2);
  });
});

describe("cutPiece", () => {
  it("gives each side its own days' hours, the weekend to neither", () => {
    // Thu, Fri, Mon, Tue at 100 minutes a day.
    expect(cutPiece(piece(5, 10, 400), NONE, nov(9))).toEqual([
      { startDate: nov(5), endDate: nov(6), minutes: 200 },
      { startDate: nov(9), endDate: nov(10), minutes: 200 },
    ]);
    expect(cutPiece(piece(5, 10, 400), NONE, nov(6))).toEqual([
      { startDate: nov(5), endDate: nov(5), minutes: 100 },
      { startDate: nov(6), endDate: nov(10), minutes: 300 },
    ]);
  });

  it("cuts in the middle when no day is given", () => {
    expect(cutPiece(piece(2, 6, 1000), NONE)).toEqual([
      { startDate: nov(2), endDate: nov(4), minutes: 600 },
      { startDate: nov(5), endDate: nov(6), minutes: 400 },
    ]);
  });

  it("halves a one-day piece to 15 minutes, on the same days", () => {
    expect(cutPiece(piece(2, 2, 100), NONE)?.map((p) => p.minutes)).toEqual([45, 55]);
    expect(cutPiece(piece(2, 2, 30), NONE)?.map((p) => p.minutes)).toEqual([15, 15]);
    // One working day, though the range is longer.
    expect(cutPiece(piece(6, 8, 120), NONE, nov(7))).toEqual([
      { startDate: nov(6), endDate: nov(8), minutes: 60 },
      { startDate: nov(6), endDate: nov(8), minutes: 60 },
    ]);
  });

  it("a piece without hours cuts into two without hours", () => {
    expect(cutPiece(piece(2, 3), NONE)?.map((p) => p.minutes)).toEqual([null, null]);
    expect(cutPiece(piece(2, 2), NONE)?.map((p) => p.minutes)).toEqual([null, null]);
  });

  it("refuses what would leave a side without hours", () => {
    expect(cutPiece(piece(2, 2, 25), NONE)).toBeNull();
    expect(cutPiece(piece(2, 4, 25), NONE)).toBeNull();
    expect(cutPiece(piece(2, 4, 300), NONE, nov(2))).toBeNull();
    expect(cutPiece(piece(5, 8, 300), NONE, nov(7))).toBeNull(); // only the weekend after it
  });

  it("weekend work can be cut too", () => {
    expect(cutPiece(piece(7, 8, 100), NONE, nov(8))).toEqual([
      { startDate: nov(7), endDate: nov(7), minutes: 50 },
      { startDate: nov(8), endDate: nov(8), minutes: 50 },
    ]);
  });
});

describe("takeDay", () => {
  it("takes one day out of the middle and leaves two pieces", () => {
    expect(takeDay(piece(5, 10, 401), NONE, nov(6))).toEqual({
      taken: { startDate: nov(6), endDate: nov(6), minutes: 100 },
      rest: [
        { startDate: nov(5), endDate: nov(5), minutes: 100 },
        { startDate: nov(9), endDate: nov(10), minutes: 201 },
      ],
    });
  });

  it("takes the first or last day and leaves one piece", () => {
    expect(takeDay(piece(2, 4, 300), NONE, nov(4))).toEqual({
      taken: { startDate: nov(4), endDate: nov(4), minutes: 100 },
      rest: [{ startDate: nov(2), endDate: nov(3), minutes: 200 }],
    });
  });

  it("a day without hours takes the first working day; one working day is halved", () => {
    expect(takeDay(piece(5, 9, 300), NONE, nov(7))?.taken).toEqual({ startDate: nov(5), endDate: nov(5), minutes: 100 });
    expect(takeDay(piece(2, 2, 120), NONE, nov(2))).toEqual({
      taken: { startDate: nov(2), endDate: nov(2), minutes: 60 },
      rest: [{ startDate: nov(2), endDate: nov(2), minutes: 60 }],
    });
  });

  it("without hours stays without; too little to share is refused", () => {
    expect(takeDay(piece(2, 4), NONE, nov(3))?.rest.map((p) => p.minutes)).toEqual([null, null]);
    expect(takeDay(piece(2, 4, 44), NONE, nov(3))).toBeNull();
    expect(takeDay(piece(2, 4, 45), NONE, nov(3))?.taken.minutes).toBe(15);
  });
});

describe("minutesWithoutDay", () => {
  const without = (p: PlanPiece, day: string, timeOff = NONE) => minutesWithoutDay(p, timeOff, day, partsWithout(p, day));

  it("takes the day's share, the rest keeps its hours per day", () => {
    expect(without(piece(2, 6, 1000), nov(2))).toEqual([800]);
    expect(without(piece(2, 6, 1000), nov(4))).toEqual([400, 400]);
    expect(without(piece(2, 6, 1000), nov(4), [off(6, 6)])).toEqual([500, 250]);
    expect(without(piece(2, 2, 60), nov(2))).toEqual([]);
  });

  it("a day off takes nothing with it, and a part with only days off has no hours", () => {
    expect(without(piece(5, 9, 300), nov(7))).toEqual([200, 100]);
    expect(without(piece(5, 7, 300), nov(6))).toEqual([150, null]);
    expect(without(piece(6, 8, 300), nov(6))).toEqual([null]);
    expect(without(piece(2, 4), nov(3))).toEqual([null, null]);
  });

  it("never leaves a part under the smallest piece", () => {
    expect(without(piece(2, 4, 20), nov(3))).toEqual([15, 15]);
  });
});

describe("random plans", () => {
  // A small seeded generator: a failure prints a case that can be run again.
  function randoms(seed: number) {
    let state = seed;
    return (max: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * max);
    };
  }

  it("every cut keeps the total to the minute, the bounds, and the hours of every day", () => {
    const random = randoms(20261226);
    let cuts = 0;
    for (let i = 0; i < 1500; i++) {
      const start = addDaysToDateString(nov(1), random(30));
      const length = random(14);
      const p: PlanPiece = {
        userId: "dora",
        startDate: start,
        endDate: addDaysToDateString(start, length),
        minutes: 15 + random(480 * (length + 1)),
      };
      const timeOff = Array.from({ length: random(4) }, () => {
        const from = addDaysToDateString(start, random(16) - 2);
        return { userId: [null, "dora", "bence"][random(3)], startDate: from, endDate: addDaysToDateString(from, random(5)) };
      });
      const day = addDaysToDateString(start, random(length + 1));
      const context = JSON.stringify({ p, timeOff, day });
      const total = p.minutes!;
      const days = workingDays(p, timeOff);
      expect(days.length, context).toBeGreaterThan(0);

      const taken = takeDay(p, timeOff, day);
      const outcomes = [cutPiece(p, timeOff, day), cutPiece(p, timeOff), taken && [taken.taken, ...taken.rest]];
      for (const parts of outcomes) {
        if (!parts) continue;
        cuts++;
        expect(plannedMinutes(parts), context).toBe(total);
        for (const part of parts) {
          expect(Number.isInteger(part.minutes) && part.minutes! >= 15, context).toBe(true);
          expect(part.startDate >= p.startDate && part.startDate <= part.endDate && part.endDate <= p.endDate, context).toBe(true);
        }
        // The parts' working days are the piece's own, each once, unless one working day was halved.
        const partDays = parts.flatMap((part) => workingDays({ userId: "dora", ...part }, timeOff));
        if (days.length > 1) expect(partDays.sort(), context).toEqual(days);
        // With enough in it that the 15 minute floor plays no part, a day keeps its hours.
        if (days.length > 1 && total / days.length >= 16) {
          for (const part of parts) {
            const perDay = minutesPerDay({ userId: "dora", ...part }, timeOff);
            expect(Math.abs(perDay - total / days.length), context).toBeLessThanOrEqual(1);
          }
        }
      }

      const ranges = partsWithout(p, day);
      const left = minutesWithoutDay(p, timeOff, day, ranges);
      expect(left, context).toHaveLength(ranges.length);
      const share = days.includes(day) ? Math.round(total / days.length) : 0;
      const withHours = left.filter((minutes) => minutes !== null).length;
      if (withHours > 0) {
        expect(left.reduce<number>((sum, m) => sum + (m ?? 0), 0), context).toBe(Math.max(total - share, 15 * withHours));
      }
    }
    expect(cuts).toBeGreaterThan(2000);
  });
});
