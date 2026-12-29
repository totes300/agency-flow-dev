// The pure part of workflows (docs/prd-workflows.md): step order, conditions,
// text fields, and when a daily trigger starts again.

import { describe, expect, it } from "vitest";
import {
  checkCondition,
  checkConditions,
  dailyEventKey,
  lastingMatch,
  fillText,
  findStep,
  firstStep,
  isClockTime,
  isDayCount,
  levelMatch,
  isUnreachable,
  stepAfter,
  stepOfBranch,
  structureProblem,
  unknownFields,
  type Condition,
  type LastingTrigger,
  type Step,
  type Facts,
  type Trigger,
} from "../workflows/model";

const ANY = { join: "all" as const, items: [] };
const at = (id: string, parentId: string | null = null, branch: "yes" | "no" | null = null) => ({ id, parentId, branch });
const say = (...place: Parameters<typeof at>): Step => ({ ...at(...place), type: "comment", text: "x" });
const fork = (...place: Parameters<typeof at>): Step => ({ ...at(...place), type: "if", conditions: ANY });
const stop = (...place: Parameters<typeof at>): Step => ({ ...at(...place), type: "stop" });

const facts: Facts = {
  texts: { title: "Logo v2", key: "ARLO-1", status: "Client review", project: "Arlow site", client: "", assignee: "Alice", due: "Jul 1", "data.plan": "Pro yearly" },
  choices: {
    status: [{ id: "s1", name: "Client review" }],
    category: [{ id: "started", name: "started" }],
    priority: [{ id: "1", name: "Urgent" }],
    project: [{ id: "p1", name: "Arlow site" }],
    client: [],
    assignee: [{ id: "u1", name: "Alice" }],
    label: [],
  },
  dueDate: "2026-07-01",
  daysLate: 3,
  level: null,
  today: "2026-07-04",
  unchanged: true,
};

describe("the order of steps", () => {
  // a, if b (yes: c, d / no: -), e
  const steps = [say("a"), fork("b"), say("c", "b", "yes"), say("d", "b", "yes"), say("e")];
  const step = (id: string) => findStep(steps, id)!;

  it("runs a way in list order and joins again after it", () => {
    expect(firstStep(steps)?.id).toBe("a");
    expect(stepAfter(steps, step("a"))?.id).toBe("b");
    expect(stepOfBranch(steps, step("b"), "yes")?.id).toBe("c");
    expect(stepAfter(steps, step("c"))?.id).toBe("d");
    expect(stepAfter(steps, step("d"))?.id).toBe("e");
    expect(stepAfter(steps, step("e"))).toBeNull();
  });

  it("goes past an empty way", () => {
    expect(stepOfBranch(steps, step("b"), "no")?.id).toBe("e");
  });

  it("leaves two levels at once", () => {
    const nested = [fork("a"), fork("b", "a", "no"), say("c", "b", "no"), say("d")];
    expect(stepAfter(nested, nested[2])?.id).toBe("d");
  });

  it("knows a step nothing leads to", () => {
    const one = [fork("a"), stop("b", "a", "yes"), say("c")];
    const both = [fork("a"), stop("b", "a", "yes"), stop("d", "a", "no"), say("c")];
    expect(isUnreachable(one, one[2])).toBe(false);
    expect(isUnreachable(both, both[3])).toBe(true);
  });

  it.each<[string, Step[]]>([
    ["the same id twice", [say("a"), say("a")]],
    ["an id with a dot", [say("a.b")]],
    ["a parent that is not an if", [say("a"), say("b", "a", "yes")]],
    ["a parent after its step", [say("b", "a", "yes"), fork("a")]],
    ["a parent without a way", [fork("a"), say("b", "a", null)]],
    ["too many steps", Array.from({ length: 51 }, (_, i) => say(`s${i}`))],
  ])("refuses %s", (_, list) => {
    expect(structureProblem(list)).not.toBeNull();
  });

  it("accepts a tree", () => expect(structureProblem(steps)).toBeNull());
});

describe("conditions", () => {
  it.each<[Condition, boolean]>([
    [{ kind: "choice", field: "status", op: "in", values: ["s1", "s2"] }, true],
    [{ kind: "choice", field: "status", op: "notIn", values: ["s1"] }, false],
    [{ kind: "choice", field: "client", op: "notIn", values: ["c1"] }, true],
    [{ kind: "choice", field: "priority", op: "in", values: ["1"] }, true],
    [{ kind: "choice", field: "assignee", op: "in", values: ["u1"] }, true],
    [{ kind: "filled", field: "client", filled: false }, true],
    [{ kind: "filled", field: "assignee", filled: false }, false],
    [{ kind: "title", contains: "LOGO" }, true],
    [{ kind: "daysLate", op: "moreThan", days: 3 }, false],
    [{ kind: "daysLate", op: "moreThan", days: 2 }, true],
    [{ kind: "dueWithin", days: 7 }, false],
    [{ kind: "unchanged" }, true],
    [{ kind: "request", field: "data.plan", op: "is", value: "pro YEARLY" }, true],
    [{ kind: "request", field: "data.plan", op: "contains", value: "month" }, false],
    [{ kind: "request", field: "data.plan", op: "isNot", value: "Free" }, true],
    [{ kind: "request", field: "data.plan", op: "filled", value: "" }, true],
    [{ kind: "request", field: "data.phone", op: "filled", value: "" }, false],
  ])("%o is %s", (condition, ok) => {
    expect(checkCondition(condition, facts).ok).toBe(ok);
  });

  it("joins by all or any, and nothing at all is true", () => {
    const items: Condition[] = [{ kind: "title", contains: "logo" }, { kind: "title", contains: "nope" }];
    expect(checkConditions({ join: "all", items }, facts).ok).toBe(false);
    expect(checkConditions({ join: "any", items }, facts).ok).toBe(true);
    expect(checkConditions({ join: "any", items: [] }, facts).ok).toBe(true);
  });
});

describe("text fields", () => {
  it("fills task fields, step outputs and the words for an empty one", () => {
    const text = "{{key}} for {{client|no client}}: {{step.a.key}} {{due}}{{nope}}";
    expect(fillText(text, facts, [{ key: "step.a.key", value: "ARLO-2" }])).toBe("ARLO-1 for no client: ARLO-2 Jul 1");
  });

  it("does not fill a field that a title brings along", () => {
    expect(fillText("{{title}}", { ...facts, texts: { ...facts.texts, title: "{{key}} $& $1" } }, [])).toBe("{{key}} $& $1");
  });

  it("knows only outputs of steps that ran for certain", () => {
    const make = (id: string, parentId: string | null, branch: "yes" | null): Step => ({
      ...at(id, parentId, branch), type: "createTask", title: "x", assignee: null, dueInDays: null, sameProject: true, onToday: false,
    });
    const trigger: Trigger = { type: "task.created", scope: ANY, subtasks: false, repeat: { mode: "every" } };
    const steps = [make("a", null, null), fork("b"), make("c", "b", "yes"), say("d")];
    expect(unknownFields("{{step.a.link}} {{title}}", { trigger, steps }, steps[3])).toEqual([]);
    expect(unknownFields("{{step.c.link}} {{constructor}}", { trigger, steps }, steps[3])).toEqual(["step.c.link", "constructor"]);
  });

  it("knows the fields of what the trigger is about", () => {
    const about = (trigger: Trigger) => unknownFields("{{number}} {{data.customer.name}} {{title}}", { trigger, steps: [say("a")] }, say("a"));
    expect(about({ type: "invoice.paid", scope: ANY, subtasks: false, repeat: { mode: "every" } })).toEqual(["data.customer.name", "title"]);
    expect(about({ type: "request", scope: ANY, subtasks: false, repeat: { mode: "every" } })).toEqual(["number", "title"]);
  });
});

describe("days", () => {
  const trigger = (type: "task.stays" | "task.late", days: number): LastingTrigger =>
    ({ type, days, ...(type === "task.stays" ? { in: [] } : {}), scope: ANY, subtasks: false, repeat: { mode: "every" } }) as LastingTrigger;

  it("counts calendar days, and passes a missed day", () => {
    const task = { statusSince: "2026-07-01", statusChangedAt: 5, dueDate: undefined };
    expect(lastingMatch(trigger("task.stays", 3), task, "2026-07-03")).toBeNull();
    expect(lastingMatch(trigger("task.stays", 3), task, "2026-07-04")).toEqual({ daysPast: 0, episode: "stays:5" });
    expect(lastingMatch(trigger("task.stays", 3), task, "2026-07-06")).toEqual({ daysPast: 2, episode: "stays:5" });
    expect(lastingMatch(trigger("task.late", 1), task, "2026-07-06")).toBeNull();
  });

  it("matches a used-up retainer and a day with too little time, once for each period", () => {
    const rest = { scope: ANY, subtasks: false, repeat: { mode: "every" as const } };
    const used = { type: "retainer.used" as const, percent: 80, ...rest };
    expect(levelMatch(used, { value: 79, of: "2026-07-01" })).toBeNull();
    expect(levelMatch(used, { value: 80, of: "2026-07-01" })).toEqual({ daysPast: 0, episode: "retainer.used:2026-07-01" });
    expect(levelMatch(used, null)).toBeNull();
    const missing = { type: "time.missing" as const, hours: 1, ...rest };
    expect(levelMatch(missing, { value: 60, of: "2026-07-01" })).toBeNull();
    expect(levelMatch(missing, { value: 59, of: "2026-07-01" })).not.toBeNull();
  });

  it("knows its hour, its weekdays, and the last day of a short month", () => {
    const clock = { type: "clock" as const, every: "week" as const, weekdays: [5], monthDay: 31, hour: 15, each: "once" as const, scope: ANY, subtasks: false, repeat: { mode: "every" as const } };
    expect(isClockTime(clock, "2026-07-03", 15)).toBe(true);
    expect(isClockTime(clock, "2026-07-03", 14)).toBe(false);
    expect(isClockTime(clock, "2026-07-02", 15)).toBe(false);
    const monthly = { ...clock, every: "month" as const };
    expect(isClockTime(monthly, "2027-02-28", 15)).toBe(true);
    expect(isClockTime(monthly, "2027-02-27", 15)).toBe(false);
    expect(isClockTime(monthly, "2026-07-30", 15)).toBe(false);
  });

  it("takes whole numbers from 1", () => {
    expect([0, -1, 1.5, NaN, 366].some(isDayCount)).toBe(false);
    expect(isDayCount(1)).toBe(true);
  });

  it("starts again only as the repeat says", () => {
    const last = { eventKey: "late:2026-07-01", day: "2026-07-02" };
    const key = (repeat: Parameters<typeof dailyEventKey>[0], episode: string, today: string, before = last) => dailyEventKey(repeat, episode, before, today);
    expect(dailyEventKey({ mode: "once" }, "e", null, "2026-07-02")).toBe("e");
    expect(key({ mode: "once" }, "late:2026-08-01", "2026-08-02")).toBeNull();
    expect(key({ mode: "every" }, "late:2026-07-01", "2026-07-09")).toBeNull();
    expect(key({ mode: "every" }, "late:2026-08-01", "2026-08-02")).toBe("late:2026-08-01");
    expect(key({ mode: "afterDays", days: 7 }, "late:2026-07-01", "2026-07-08")).toBeNull();
    expect(key({ mode: "afterDays", days: 7 }, "late:2026-07-01", "2026-07-09")).toBe("late:2026-07-01@2026-07-09");
    expect(key({ mode: "afterDays", days: 7 }, "late:2026-07-01", "2026-07-15", { eventKey: "late:2026-07-01@2026-07-09", day: "2026-07-09" })).toBeNull();
  });
});
