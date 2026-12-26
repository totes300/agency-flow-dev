import { describe, it, expect } from "vitest";
import type { Id, TableNames } from "@/convex/_generated/dataModel";
import { hoursAfter, planChangeText, renderPlan, statedKind, type PlanData } from "../plan-render";
import { renderSavePlan, renderSaveTimeOff } from "../render";

const ctx = { appOrigin: "https://app.test" };
const id = <T extends TableNames>(value: string) => value as Id<T>;

type Person = PlanData["people"][number];
const day = (date: string, minutes: number, dayOff = false): Person["days"][number] => ({
  date, minutes, dayOff, over: minutes > 480.5, free: dayOff ? 0 : Math.max(0, 480 - minutes),
});

const alice: Person = {
  id: id("u1"), name: "Alice", email: "alice@x.test", mine: true,
  days: [
    day("2026-11-02", 580), day("2026-11-03", 146.67), day("2026-11-04", 146.67), day("2026-11-05", 0, true),
    day("2026-11-06", 480), day("2026-11-07", 60, true), day("2026-11-08", 0, true),
  ],
  minutes: 1413.34, free: 666.66, off: [{ date: "2026-11-05", kind: "off", name: null }], vacationDays: 3,
  bars: [
    { id: id("s1"), task: { identifier: "ARLO-1", title: "Hero", client: "Arlow", done: false, pastDue: "2026-11-03" }, startDate: "2026-11-02", endDate: "2026-11-04", minutes: 440, workingDays: 3 },
    { id: id("s2"), task: null, startDate: "2026-11-06", endDate: "2026-11-06", minutes: null, workingDays: 1 },
  ],
  moreBars: 0,
  today: [{ identifier: "ARLO-9", title: "Alt texts" }, null],
};
const task: PlanData["tasks"]["rows"][number] = {
  identifier: "ARLO-2", title: "Copy", estimateMinutes: 600, plannedMinutes: 200, minutesLeft: 400, createdAt: Date.UTC(2026, 10, 1),
  dueDate: "2026-11-01", overdue: true, client: "Arlow", category: "Design", status: "Next up", assignees: ["Alice"],
};
const plan: PlanData = {
  timezone: "UTC", today: "2026-11-04", from: "2026-11-02", to: "2026-11-08", year: 2026, order: "newest", list: "to_plan", narrowed: false,
  people: [alice],
  timeOff: [{ id: id("o1"), member: null, kind: "holiday", name: "Founders", startDate: "2026-11-06", endDate: "2026-11-06", workingDays: 1 }],
  tasks: { total: 1, incomplete: false, rows: [task] },
};

describe("renderPlan", () => {
  it("never lets a hidden reason read as \"not sick\"", () => {
    expect(statedKind({ kind: "off", name: null })).toBe("off (reason private, only admins see it)");
    expect(statedKind({ kind: "vacation", name: null })).toBe("vacation");
  });

  it("says a person's days in one line, with bars, time off and tasks by ref", () => {
    const lines = renderPlan(plan, ctx).split("\n");
    expect(lines).toContain("- Alice (you) · alice@x.test · 23h 33m planned, 11h 7m free · 3 vacation days in 2026");
    // Same days in a row are one; the reason stays "off" when the caller may not know more; an empty weekend is not listed.
    expect(lines).toContain(
      "  Mon 11-02: 9h 40m, over 8h; Tue 11-03 – Wed 11-04: 2h 27m, 5h 33m free; Thu 11-05: off; Fri 11-06: 8h, full; Sat 11-07: off (weekend), but 1h planned",
    );
    expect(lines).toContain("  - bar s1 · ARLO-1 · Hero · Arlow · 2026-11-02 – 2026-11-04 · 7h 20m (2h 27m × 3 days) · runs past its due date 2026-11-03");
    expect(lines).toContain("  - bar s2 · a task you cannot open · 2026-11-06 · no hours yet");
    expect(lines).toContain("  - on Today without a bar for today: ARLO-9 · Alt texts; a task you cannot open");
    expect(lines).toContain('- time off o1 · everyone · holiday "Founders" · 2026-11-06 · 1 working day');
    expect(lines).toContain(
      "- ARLO-2 · Copy · 6h 40m left of 10h (3h 20m planned) · due 2026-11-01 (overdue) · created 2026-11-01 · Arlow · Design · Next up · Alice",
    );
    expect(renderPlan({ ...plan, tasks: { ...plan.tasks, rows: [{ ...task, estimateMinutes: null, minutesLeft: null, plannedMinutes: 0 }] } }, ctx)).toContain("Copy · no estimate · due");
  });

  it("a filter says that hours count all work, next to what matches", () => {
    const text = renderPlan({ ...plan, narrowed: true, people: [{ ...alice, matching: { minutes: 440, bars: 1, of: 2 } }] }, ctx);
    expect(text).toContain("Hours per day and free time count all of a person's work.");
    expect(text).toContain("7h 20m of it matches your filter (1 of 2 bars)");
  });

  it("cuts to the space left and says what is missing and how to get it", () => {
    const big: PlanData = {
      ...plan,
      people: Array.from({ length: 30 }, (_, i) => ({ ...alice, name: `Person ${i}`, bars: Array.from({ length: 6 }, () => alice.bars[0]), moreBars: 2 })),
      tasks: { total: 400, incomplete: true, rows: Array.from({ length: 100 }, () => task) },
    };
    const full = renderPlan(big, ctx);
    expect(full).toContain('(2 more bars; narrow with plan.members ["alice@x.test"] or fewer days. The hours above count them.)');
    expect(full).toContain("(300 more tasks; narrow with plan.clients, plan.categories or plan.search.)");
    expect(full).toContain("some are missing here");
    for (const budget of [20_000, 6_000]) {
      const text = renderPlan(big, { ...ctx, budget });
      expect(text.length).toBeLessThanOrEqual(budget);
      const count = (pattern: RegExp) => (text.match(pattern) ?? []).length;
      const bars = [...text.matchAll(/\((\d+) more bars/g)].map((m) => Number(m[1]));
      expect(count(/ {2}- bar /g) + bars.reduce((sum, n) => sum + n, 0)).toBe(8 * count(/- Person /g));
      expect(count(/- ARLO-2 /g) + Number(text.match(/\((\d+) more tasks/)![1])).toBe(400);
      const people = text.match(/\((\d+) more people/);
      expect(count(/- Person /g) + Number(people?.[1] ?? 0)).toBe(30);
    }
  });

  it("cuts one person's bars too", () => {
    const one: PlanData = { ...plan, people: [{ ...alice, bars: Array.from({ length: 60 }, () => alice.bars[0]), moreBars: 0 }] };
    const text = renderPlan(one, { ...ctx, budget: 5_000 });
    expect(text.length).toBeLessThanOrEqual(5_000);
    expect(text).toMatch(/\(\d+ more bars/);
  });
});

describe("hours after a write", () => {
  it("stand below the saved bars, with the amount nobody gave", () => {
    const text = renderSavePlan(
      {
        tool: "save_plan", replayed: false,
        items: [{
          segmentId: id("s9"), task: { identifier: "ARLO-2", title: "Copy" }, member: { id: id("u1"), name: "Alice" }, startDate: "2026-11-02",
          endDate: "2026-11-03", minutes: 400, workingDays: 2, amount: "estimate", action: "created",
        }],
        hours: { people: [{ id: id("u1"), name: "Alice", days: [day("2026-11-02", 500), day("2026-11-03", 200)], more: { days: 4, over: 1 } }], morePeople: 1 },
      },
      ctx,
    );
    expect(text).toContain("6h 40m (3h 20m × 2 days) · amount not given: what was left of the estimate · created");
    expect(text).toContain("- Alice: Mon 11-02: 8h 20m, over 8h; Tue 11-03: 3h 20m, 4h 40m free; and 4 more days, 1 over 8h");
    expect(text).toContain("- and 1 more person");
    expect(text).toMatch(/fetch\("plan"\) shows every person and day\.$/);
  });

  it("nothing touched says nothing; a holiday nobody works on says so", () => {
    expect(hoursAfter(undefined)).toEqual([]);
    expect(hoursAfter({ people: [] })).toEqual(["Hours: nobody has work planned on these days."]);
    expect(
      renderSaveTimeOff({
        tool: "save_time_off", replayed: true,
        items: [{ timeOffId: id("o1"), member: { id: id("u1"), name: "Alice" }, kind: "off", name: null, startDate: "2026-11-02", endDate: "2026-11-03", workingDays: 2, action: "created" }],
      }),
    ).toMatch(/Replayed: [^]*- time off o1 · Alice · off · 2026-11-02 – 2026-11-03 · 2 working days · created$/);
  });
});

describe("plan changes", () => {
  it("shows only what differs as before → after", () => {
    const bar = { member: "Alice", startDate: "2026-11-02", endDate: "2026-11-03", minutes: 120 };
    const text = (before: typeof bar | null, after: typeof bar | null, type: "plan_added" | "plan_changed" | "plan_removed") =>
      planChangeText({ at: 0, actor: "Admin", via: null, comment: null, type, task: null, bar: { ref: id("s1"), before, after } });
    expect(text(null, bar, "plan_added")).toBe("planned · Alice · 2026-11-02 – 2026-11-03 · 2h · bar s1");
    expect(text(bar, { ...bar, member: "Bob", minutes: 180 }, "plan_changed")).toBe("plan changed · Alice → Bob · 2026-11-02 – 2026-11-03 · 2h → 3h · bar s1");
    expect(text(bar, null, "plan_removed")).toContain("taken off the plan · Alice");
  });
});
