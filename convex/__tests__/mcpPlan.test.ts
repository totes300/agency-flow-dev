// @vitest-environment edge-runtime
//
// Planner v3 over MCP (docs/prd-planner-v3.md §6): fetch("plan"), hours and
// split on save_plan, save_time_off, the hours after every write that touches
// the plan, and the plan's rows in fetch("changes"). The numbers themselves
// are pinned in planHours.test.ts; here: that an agent gets the same ones,
// may do what its person may, and never learns why a teammate is away.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { connectMembers } from "./helpers/mcpConnections";
import { CALLERS, nov, OTHER, ORG, planWorld, storedLog, storedPieces, type Caller } from "./helpers/planWorld";
import { taskRow } from "./helpers/taskFixtures";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

/** Wednesday 4 November 2026. */
const NOW = Date.UTC(2026, 10, 4, 12);
const CLAUDE = "client_claude";
const GROK = "client_grok";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const as = (t: T, caller: Caller, clientId = CLAUDE) =>
  t.withIdentity({ subject: CALLERS[caller].subject, issuer: "https://clerk.test", client_id: clientId, org_id: CALLERS[caller].orgId });

const email = (caller: Caller) => `${caller}@x.test`;

async function setup() {
  const t = createT();
  const f = await planWorld(t);
  await t.run(async (ctx) => {
    for (const caller of ["admin", "alice", "bob", "other"] as const) await ctx.db.patch(f[caller], { email: email(caller) });
    await ctx.db.patch(f.robot, { email: "robot@x.test" });
    await connectMembers(ctx, [CLAUDE, GROK]);
  });
  return { t, ...f };
}

type PlanItems = (typeof api.mcp.write.savePlan)["_args"]["items"];
type TimeOffItems = (typeof api.mcp.write.saveTimeOff)["_args"]["items"];
type PlanArgs = Partial<(typeof api.mcp.fetch.plan)["_args"]>;
type ChangesArgs = Partial<(typeof api.mcp.fetch.changes)["_args"]>;

const savePlan = (t: T, caller: Caller, items: PlanItems, idempotencyKey?: string, clientId?: string) =>
  as(t, caller, clientId).mutation(api.mcp.write.savePlan, { items, idempotencyKey, clientName: "Claude" });
const saveTimeOff = (t: T, caller: Caller, items: TimeOffItems, idempotencyKey?: string) =>
  as(t, caller).mutation(api.mcp.write.saveTimeOff, { items, idempotencyKey, clientName: "Claude" });
const remove = (t: T, caller: Caller, refs: string[]) =>
  as(t, caller).mutation(api.mcp.write.remove, { refs, deleteTimeEntries: false, clientName: "Claude" });
const readPlan = (t: T, caller: Caller, args: PlanArgs = {}) =>
  as(t, caller).query(api.mcp.fetch.plan, { order: "newest", tasks: "to_plan", now: NOW, ...args });
const changes = (t: T, caller: Caller, args: ChangesArgs = {}, clientId?: string) =>
  as(t, caller, clientId).query(api.mcp.fetch.changes, { excludeSelf: false, includeText: true, limit: 100, now: Date.now() + 60_000, ...args });

type Plan = Awaited<ReturnType<typeof readPlan>>;
const personIn = (plan: Plan, name: string) => plan.people.find((person) => person.name === name)!;
const minutesOf = (days: { minutes: number }[]) => days.map((day) => Math.round(day.minutes));
/** `Alice 02:240 03:240/off`: the hours a write reported, day by day. */
const reported = (hours: Awaited<ReturnType<typeof savePlan>>["hours"]) =>
  hours?.people.map(
    (person) =>
      `${person.name} ${person.days.map((d) => `${d.date.slice(8)}:${Math.round(d.minutes)}${d.over ? "/over" : ""}${d.dayOff ? "/off" : ""}`).join(" ")}`,
  );

// ─── fetch("plan") ───────────────────────────────────────────────────────────

describe('fetch("plan")', () => {
  it("this week by default: hours, over 8h, free, days off, bars, time off and vacation days", async () => {
    const { t, estimated, open } = await setup();
    await saveTimeOff(t, "admin", [
      { everyone: true, name: "Founders", startDate: nov(6) },
      { member: email("alice"), kind: "vacation", startDate: nov(5) },
    ]);
    const saved = await savePlan(t, "admin", [
      { task: estimated, member: email("alice"), startDate: nov(2), endDate: nov(6), minutes: 540 },
      { task: open, member: email("alice"), startDate: nov(2), minutes: 400 },
      { task: open, member: email("bob"), startDate: nov(7), minutes: 60 },
    ]);
    const plan = await readPlan(t, "admin");
    expect(plan).toMatchObject({ today: nov(4), from: nov(2), to: nov(8), list: "to_plan", narrowed: false });
    // An agent and people of another organization are never rows.
    expect(plan.people.map((p) => p.name).sort()).toEqual(["Admin", "Alice", "Bob"]);

    const alice = personIn(plan, "Alice");
    // 9 hours over Monday to Wednesday: Thursday is vacation, Friday a holiday.
    expect(minutesOf(alice.days)).toEqual([580, 180, 180, 0, 0, 0, 0]);
    expect(alice.days.map((d) => d.over)).toEqual([true, false, false, false, false, false, false]);
    expect(alice.days.map((d) => Math.round(d.free))).toEqual([0, 300, 300, 0, 0, 0, 0]);
    expect(alice.off).toEqual([
      { date: nov(5), kind: "vacation", name: null },
      { date: nov(6), kind: "holiday", name: "Founders" },
    ]);
    expect(alice).toMatchObject({ minutes: 940, free: 600, vacationDays: 1, email: email("alice"), mine: false, moreBars: 0 });
    expect(alice.bars.map((bar) => [bar.id, bar.task?.title, bar.task?.client, bar.minutes, bar.workingDays])).toEqual([
      [saved.items[0].segmentId, "Estimated", "Arlow", 540, 3],
      [saved.items[1].segmentId, "No estimate", null, 400, 1],
    ]);
    // Work on a weekend counts there.
    expect(minutesOf(personIn(plan, "Bob").days)).toEqual([0, 0, 0, 0, 0, 60, 0]);
    expect(plan.timeOff.map((e) => [e.member, e.kind, e.startDate, e.workingDays])).toEqual([
      ["Alice", "vacation", nov(5), 1],
      [null, "holiday", nov(6), 1],
    ]);
  });

  it("lists tasks still to plan, or every open one, as the side panel does", async () => {
    const { t, status, client, admin, estimated, open } = await setup();
    const mk = (title: string, extra: Partial<Parameters<typeof taskRow>[0]>) =>
      t.run((ctx) => ctx.db.insert("tasks", taskRow({ orgId: ORG, title, statusId: status, statusCategory: "unstarted", createdBy: admin, ...extra })));
    await mk("Old", { createdAt: NOW - 9_000 });
    await mk("Older, Arlow", { createdAt: NOW - 10_000, clientId: client });
    await mk("Overdue", { createdAt: NOW - 20_000, dueDate: nov(1) });
    await mk("Due in a week", { createdAt: NOW - 30_000, dueDate: nov(11) });
    await mk("Due later", { createdAt: NOW - 8_000, dueDate: nov(12) });
    await savePlan(t, "admin", [
      { task: estimated, startDate: nov(2), minutes: 200 },
      { task: open, startDate: nov(2) },
    ]);
    const titles = async (args: PlanArgs) => (await readPlan(t, "admin", args)).tasks.rows.map((row) => row.title);

    // "No estimate" has a bar, so it is planned; "Estimated" has 400 minutes left.
    expect(await titles({})).toEqual(["Overdue", "Due in a week", "Estimated", "Due later", "Old", "Older, Arlow"]);
    expect(await titles({ order: "oldest" })).toEqual(["Overdue", "Due in a week", "Older, Arlow", "Old", "Due later", "Estimated"]);
    expect(await titles({ order: "client" })).toEqual(["Overdue", "Due in a week", "Estimated", "Older, Arlow", "Due later", "Old"]);
    expect(await titles({ tasks: "open" })).toContain("No estimate");
    expect(await titles({ search: "ARLOW" })).toEqual(["Estimated", "Older, Arlow"]);
    const { tasks } = await readPlan(t, "admin");
    expect(tasks.total).toBe(6);
    expect(tasks.rows.find((row) => row.title === "Estimated")).toMatchObject({
      estimateMinutes: 600, plannedMinutes: 200, minutesLeft: 400, dueDate: nov(20), overdue: false,
      client: "Arlow", category: "Design", status: "Next up", assignees: ["Admin"],
    });
    expect(tasks.rows[0]).toMatchObject({ overdue: true, minutesLeft: null });

    // Planned in full: gone from the list, whoever does the work.
    await savePlan(t, "admin", [{ task: estimated, member: email("bob"), startDate: nov(3), minutes: 400 }]);
    expect(await titles({})).not.toContain("Estimated");
  });

  it("filters narrow bars and tasks, never a person's hours", async () => {
    const { t, estimated, open, client } = await setup();
    await savePlan(t, "admin", [
      { task: estimated, member: email("alice"), startDate: nov(2), minutes: 120 },
      { task: open, member: email("alice"), startDate: nov(2), minutes: 300 },
    ]);
    for (const args of [{ clients: [client] }, { categories: ["Design"] }] satisfies PlanArgs[]) {
      const plan = await readPlan(t, "admin", { ...args, members: [email("alice")] });
      expect(plan.people).toHaveLength(1);
      expect(plan.narrowed).toBe(true);
      expect(plan.people[0].bars.map((bar) => bar.task?.title)).toEqual(["Estimated"]);
      expect(plan.people[0]).toMatchObject({ minutes: 420, matching: { minutes: 120, bars: 1, of: 2 } });
      expect(plan.people[0].days[0]).toMatchObject({ minutes: 420, free: 60 });
      expect(plan.tasks.rows.map((row) => row.title)).toEqual(["Estimated"]);
    }
  });

  it("refuses a bad range, unknown names and refs of another organization", async () => {
    const { t, other } = await setup();
    await expect(readPlan(t, "admin", { from: nov(9), to: nov(2) })).rejects.toThrow("on or after");
    await expect(readPlan(t, "admin", { from: "2026-01-01", to: "2026-12-31" })).rejects.toThrow("at most 62 days");
    await expect(readPlan(t, "admin", { categories: ["Nope"] })).rejects.toThrow("Nope");
    await expect(readPlan(t, "admin", { members: [other] })).rejects.toThrow();
    await expect(readPlan(t, "admin", { members: ["robot@x.test"] })).resolves.toMatchObject({ people: [] });
    const theirs = await readPlan(t, "other");
    expect(theirs.people.map((p) => p.name)).toEqual(["Other"]);
    expect(JSON.stringify(theirs)).not.toContain("Estimated");
  });

  it("a member reads everybody's plan and why they themselves are away, others only off", async () => {
    const { t } = await setup();
    await saveTimeOff(t, "admin", [
      { member: email("alice"), kind: "sick", startDate: nov(2) },
      { member: email("bob"), kind: "other", startDate: nov(3) },
      { member: email("bob"), kind: "vacation", startDate: nov(4) },
    ]);
    const kinds = async (caller: Caller) => {
      const plan = await readPlan(t, caller);
      expect(plan.people.flatMap((p) => p.off.map((o) => o.kind)).sort()).toEqual(plan.timeOff.map((e) => e.kind).sort());
      return plan.timeOff.map((e) => e.kind);
    };
    expect(await kinds("admin")).toEqual(["sick", "other", "vacation"]);
    expect(await kinds("alice")).toEqual(["sick", "off", "vacation"]);
    expect(await kinds("bob")).toEqual(["off", "other", "vacation"]);
  });
});

// ─── save_plan: hours ────────────────────────────────────────────────────────

describe("save_plan hours", () => {
  it("total or per day; without an amount what is left of the estimate, else 2 hours a day", async () => {
    const { t, estimated, open } = await setup();
    const saved = await savePlan(t, "admin", [
      { task: estimated, startDate: nov(2), endDate: nov(3), minutes: 90 },
      { task: estimated, startDate: nov(5), endDate: nov(9), minutesPerDay: 60 },
      { task: estimated, startDate: nov(10) },
      { task: estimated, startDate: nov(11), endDate: nov(12) },
      { task: open, startDate: nov(13), endDate: nov(16) },
    ]);
    // Thursday to Monday is three working days; 600 - 90 - 180 = 330 is left.
    expect(saved.items.map((i) => [i.minutes, i.workingDays, i.amount])).toEqual([
      [90, 2, undefined],
      [180, 3, undefined],
      [330, 1, "estimate"],
      [240, 2, "default"],
      [240, 2, "default"],
    ]);
    expect((await storedPieces(t)).map((p) => p.minutes)).toEqual([90, 180, 330, 240, 240]);
  });

  it("says so when the days given cannot hold all that is left of the estimate", async () => {
    const { t, estimated } = await setup();
    await t.run(async (ctx) => await ctx.db.patch(estimated, { estimateMinutes: 2400 }));
    const { items } = await savePlan(t, "admin", [{ task: estimated, startDate: nov(2) }]);
    expect(items[0]).toMatchObject({ minutes: 1440, amount: "estimate_part" });
  });

  it("minutesPerDay with a move counts the new person's working days", async () => {
    const { t, open } = await setup();
    await saveTimeOff(t, "admin", [{ member: email("bob"), kind: "vacation", startDate: nov(10) }]);
    const { items } = await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(2), minutes: 60 }]);
    const moved = await savePlan(t, "admin", [
      { ref: items[0].segmentId, member: email("bob"), startDate: nov(9), endDate: nov(13), minutesPerDay: 120 },
    ]);
    expect(moved.items[0]).toMatchObject({ minutes: 480, workingDays: 4, member: { name: "Bob" } });
    // Before and after: Alice's Monday is free again, Bob's week carries it.
    expect(reported(moved.hours)).toEqual(["Alice 02:0", "Bob 09:120 10:0/off 11:120 12:120 13:120"]);
    // A move alone keeps the total.
    const shorter = await savePlan(t, "admin", [{ ref: items[0].segmentId, endDate: nov(11) }]);
    expect(shorter.items[0]).toMatchObject({ minutes: 480, workingDays: 2 });
  });

  it("says what is over 8 hours or on a day off, and refuses neither", async () => {
    const { t, open } = await setup();
    const saved = await savePlan(t, "admin", [
      { task: open, member: email("alice"), startDate: nov(2), minutes: 600 },
      { task: open, member: email("alice"), startDate: nov(7), minutes: 60 },
    ]);
    expect(reported(saved.hours)).toEqual(["Alice 02:600/over 07:60/off"]);
    expect(saved.hours!.people[0].days[0].free).toBe(0);
  });

  it("refuses both amounts, fractions, too little and too much, and then saves nothing", async () => {
    const { t, open } = await setup();
    const bad: [PlanItems[number], string][] = [
      [{ task: open, startDate: nov(2), minutes: 60, minutesPerDay: 60 }, "not both"],
      [{ task: open, startDate: nov(2), minutes: 60.5 }, "whole"],
      [{ task: open, startDate: nov(2), minutes: 5 }, "15"],
      [{ task: open, startDate: nov(2), minutesPerDay: 1441 }, "at most 24 a day"],
      [{ task: open, startDate: nov(2), split: { minutes: 30 } }, "pass its ref"],
    ];
    for (const [item, message] of bad) {
      await expect(savePlan(t, "admin", [{ task: open, startDate: nov(3) }, item]), JSON.stringify(item)).rejects.toThrow(message);
    }
    expect(await storedPieces(t)).toEqual([]);
    expect(await storedLog(t)).toEqual([]);
  });
});

describe("save_plan split", () => {
  async function bar(minutes = 601) {
    const world = await setup();
    const { items } = await savePlan(world.t, "admin", [
      { task: world.open, member: email("alice"), startDate: nov(2), endDate: nov(6), minutes },
    ]);
    const split = (value: NonNullable<PlanItems[number]["split"]>, caller: Caller = "admin") =>
      savePlan(world.t, caller, [{ ref: items[0].segmentId, split: value }]);
    return { ...world, ref: items[0].segmentId, split };
  }

  it.each([
    ["in the middle", {}, [nov(2), nov(4), 361], [nov(5), nov(6), 240]],
    ["before a day", { date: nov(3) }, [nov(2), nov(2), 120], [nov(3), nov(6), 481]],
    ["an amount, same days", { minutes: 100 }, [nov(2), nov(6), 501], [nov(2), nov(6), 100]],
    ["before a day, own amounts", { date: nov(4), minutes: 100 }, [nov(2), nov(3), 501], [nov(4), nov(6), 100]],
    ["to other dates", { minutes: 300, startDate: nov(9) }, [nov(2), nov(6), 301], [nov(9), nov(9), 300]],
  ])("%s keeps the total", async (_name, value, first, second) => {
    const { t, split, ref } = await bar();
    const saved = await split(value);
    expect(saved.items.map((i) => [i.startDate, i.endDate, i.minutes])).toEqual([first, second]);
    expect(saved.items.map((i) => [i.action, i.splitFrom])).toEqual([["updated", undefined], ["created", ref]]);
    expect((await storedPieces(t)).reduce((sum, p) => sum + p.minutes!, 0)).toBe(601);
  });

  it("hands a part to another member", async () => {
    const { split } = await bar(600);
    const saved = await split({ minutes: 240, member: email("bob"), startDate: nov(5), endDate: nov(6) });
    expect(saved.items.map((i) => [i.member.name, i.minutes])).toEqual([["Alice", 360], ["Bob", 240]]);
    expect(reported(saved.hours)).toEqual(["Alice 02:72 03:72 04:72 05:72 06:72", "Bob 05:120 06:120"]);
  });

  it("refuses a cut with nothing on one side, too little, or other fields next to it", async () => {
    const { t, split, ref } = await bar(600);
    await expect(split({ date: nov(2) })).rejects.toThrow("no work on one side");
    await expect(split({ date: nov(20), minutes: 60 })).rejects.toThrow("no work on one side");
    await expect(split({ minutes: 590 })).rejects.toThrow("15–585");
    await expect(split({ endDate: nov(6) })).rejects.toThrow("split.startDate");
    await expect(savePlan(t, "admin", [{ ref, endDate: nov(9), split: {} }])).rejects.toThrow("split goes alone");
    // Her own bar, but not somebody else's row.
    await expect(split({ member: email("bob") }, "alice")).rejects.toThrow();
    expect(await storedPieces(t)).toMatchObject([{ minutes: 600 }]);
    await expect(split({}, "alice")).resolves.toMatchObject({ items: [{}, {}] });
  });
});

// ─── save_time_off and delete ────────────────────────────────────────────────

describe("save_time_off", () => {
  it("adds, changes and removes; the hours move and the result shows where", async () => {
    const { t, open } = await setup();
    await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(2), endDate: nov(4), minutes: 360 }]);
    const added = await saveTimeOff(t, "admin", [{ member: email("alice"), kind: "sick", startDate: nov(3) }]);
    expect(added.items).toMatchObject([{ member: { name: "Alice" }, kind: "sick", startDate: nov(3), endDate: nov(3), workingDays: 1, action: "created" }]);
    expect(reported(added.hours)).toEqual(["Alice 02:180 03:0/off 04:180"]);

    const ref = added.items[0].timeOffId;
    const changed = await saveTimeOff(t, "admin", [{ ref, startDate: nov(2), endDate: nov(3) }]);
    expect(reported(changed.hours)).toEqual(["Alice 02:0/off 03:0/off 04:360"]);
    expect((await saveTimeOff(t, "admin", [{ ref, kind: "sick" }])).items[0].action).toBe("unchanged");

    const record = (await as(t, "admin").query(api.mcp.fetch.records, { refs: [ref], include: [], now: NOW })).results[0];
    expect(record).toMatchObject({ ok: true, record: { type: "time_off", member: "Alice", kind: "sick", startDate: nov(2), workingDays: 2 } });

    const gone = await remove(t, "admin", [ref]);
    expect(gone.items).toMatchObject([{ type: "time_off", action: "deleted", label: `time off ${nov(2)} – ${nov(3)} · Alice` }]);
    expect(reported(gone.hours)).toEqual(["Alice 02:120 03:120 04:120"]);
  });

  it("a public holiday is everyone's, and only people with work that day are reported", async () => {
    const { t, open } = await setup();
    await savePlan(t, "admin", [{ task: open, member: email("bob"), startDate: nov(5), endDate: nov(6), minutes: 240 }]);
    const saved = await saveTimeOff(t, "admin", [{ everyone: true, name: "Founders", startDate: nov(6) }]);
    expect(saved.items[0]).toMatchObject({ member: null, kind: "holiday", name: "Founders" });
    expect(reported(saved.hours)).toEqual(["Bob 05:240 06:0/off"]);
    expect((await saveTimeOff(t, "admin", [{ everyone: true, startDate: nov(20) }])).hours).toEqual({ people: [] });
  });

  it("members record their own, nobody else's and no holiday", async () => {
    const { t } = await setup();
    expect((await saveTimeOff(t, "alice", [{ kind: "sick", startDate: nov(2) }])).items[0]).toMatchObject({ member: { name: "Alice" }, kind: "sick" });
    const { items } = await saveTimeOff(t, "admin", [{ member: email("bob"), kind: "sick", startDate: nov(3) }]);
    const refused = [
      saveTimeOff(t, "alice", [{ member: email("bob"), kind: "vacation", startDate: nov(4) }]),
      saveTimeOff(t, "alice", [{ everyone: true, startDate: nov(4) }]),
      saveTimeOff(t, "alice", [{ ref: items[0].timeOffId, endDate: nov(5) }]),
      remove(t, "alice", [items[0].timeOffId]),
    ];
    for (const call of refused) {
      const error = await call.then(() => null, (e: Error) => e.message);
      expect(error).toBeTruthy();
      expect(error).not.toMatch(/sick/i);
    }
    await expect(saveTimeOff(t, "alice", [{ startDate: nov(9) }])).rejects.toThrow("kind is required");
    await expect(saveTimeOff(t, "admin", [{ everyone: true, member: "me", startDate: nov(9) }])).rejects.toThrow("not both");
    const seen = (await as(t, "alice").query(api.mcp.fetch.records, { refs: [items[0].timeOffId], include: [], now: NOW })).results[0];
    expect(seen).toMatchObject({ ok: true, record: { kind: "off", member: "Bob" } });
  });

  it("a replay writes nothing and tells no more than the caller may know now", async () => {
    const { t, admin } = await setup();
    const items: TimeOffItems = [{ member: email("bob"), kind: "sick", startDate: nov(3) }];
    const first = await saveTimeOff(t, "admin", items, "key-1");
    expect(await saveTimeOff(t, "admin", items, "key-1")).toEqual({ ...first, replayed: true });
    expect(await storedLog(t)).toHaveLength(1);
    // The admin has become a member since.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("orgMembers").collect()).find((m) => m.userId === admin)!;
      await ctx.db.patch(row._id, { role: "member" });
    });
    const replay = await saveTimeOff(t, "admin", items, "key-1");
    expect(replay.items[0].kind).toBe("off");
    expect(JSON.stringify(replay)).not.toContain("sick");
  });
});

describe("rights and other organizations", () => {
  it("a member plans only their own row", async () => {
    const { t, estimated, alice } = await setup();
    // Alice can open the task only once it is hers.
    await as(t, "admin").mutation(api.mcp.write.saveTasks, { items: [{ ref: estimated, assignees: [email("alice")] }], clientName: "Claude" });
    await savePlan(t, "alice", [{ task: estimated, startDate: nov(2), minutes: 60 }]);
    await expect(savePlan(t, "alice", [{ task: estimated, member: email("bob"), startDate: nov(2) }])).rejects.toThrow(/your own|only/i);
    expect(await storedPieces(t)).toMatchObject([{ userId: alice, minutes: 60 }]);
    await expect(savePlan(t, "admin", [{ task: estimated, member: "robot@x.test", startDate: nov(2) }])).rejects.toThrow();
  });

  it("refs of another organization are not found, for plan and time off alike", async () => {
    const { t, open } = await setup();
    const theirs = await saveTimeOff(t, "other", [{ kind: "sick", startDate: nov(2) }]);
    const { items } = await savePlan(t, "admin", [{ task: open, startDate: nov(2) }]);
    const ref = theirs.items[0].timeOffId;
    await expect(saveTimeOff(t, "admin", [{ ref, endDate: nov(3) }])).rejects.toThrow(/not found|No /i);
    await expect(remove(t, "admin", [ref])).rejects.toThrow(/not found|No /i);
    await expect(savePlan(t, "other", [{ ref: items[0].segmentId, split: {} }])).rejects.toThrow(/not found|No /i);
    const read = await as(t, "admin").query(api.mcp.fetch.records, { refs: [ref], include: [], now: NOW });
    expect(read.results[0].ok).toBe(false);
    expect((await readPlan(t, "admin")).timeOff).toEqual([]);
  });
});

describe("tasks and clients", () => {
  it("archiving, restoring and deleting a task report the days its bars were on", async () => {
    const { t, open } = await setup();
    await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(2), minutes: 120 }]);
    const save = (item: { archived?: boolean; title?: string }) =>
      as(t, "admin").mutation(api.mcp.write.saveTasks, { items: [{ ref: open, ...item }], clientName: "Claude" });
    expect((await save({ title: "Renamed" })).hours).toBeUndefined();
    expect(reported((await save({ archived: true })).hours)).toEqual(["Alice 02:0"]);
    expect(reported((await save({ archived: false })).hours)).toEqual(["Alice 02:120"]);
    expect(reported((await remove(t, "admin", [open])).hours)).toEqual(["Alice 02:0"]);
  });

  it("save_clients takes the colour names the app shows", async () => {
    const { t, client } = await setup();
    const save = (color: string) => as(t, "admin").mutation(api.mcp.write.saveClients, { items: [{ ref: client, color }], clientName: "Claude" });
    expect((await save("Orange")).items[0].color).toBe("amber");
    expect((await save("brown")).items[0].color).toBe("coral");
    expect((await save("amber")).items[0]).toMatchObject({ color: "amber", action: "updated" });
    await expect(save("mauve")).rejects.toThrow(/orange[^]*brown/i);
  });
});

// ─── fetch("changes") ────────────────────────────────────────────────────────

describe("the plan in fetch changes", () => {
  const PLAN_TYPES = ["plan_added", "plan_changed", "plan_removed", "time_off_added", "time_off_changed", "time_off_removed"];

  it("tells what happened to bars and time off, before and after, with who did it", async () => {
    const { t, open } = await setup();
    const { items } = await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(2), minutes: 60 }]);
    await savePlan(t, "admin", [{ ref: items[0].segmentId, member: email("bob"), minutes: 90 }]);
    await remove(t, "admin", [items[0].segmentId]);
    await saveTimeOff(t, "admin", [{ everyone: true, name: "Founders", startDate: nov(6) }]);
    const feed = await changes(t, "bob", { types: PLAN_TYPES });
    const [alice, bob] = [
      { member: "Alice", startDate: nov(2), endDate: nov(2), minutes: 60 },
      { member: "Bob", startDate: nov(2), endDate: nov(2), minutes: 90 },
    ];
    expect(feed.changes).toMatchObject([
      { type: "plan_added", actor: "Admin", via: "Claude", task: { title: "No estimate" }, bar: { before: null, after: alice } },
      { type: "plan_changed", bar: { ref: items[0].segmentId, before: alice, after: bob } },
      { type: "plan_removed", bar: { before: bob, after: null } },
      { type: "time_off_added", task: null, timeOff: { before: null, after: { member: null, kind: "holiday", name: "Founders" } } },
    ]);
    // Filters work on them, and a task's own changes stay apart.
    expect((await changes(t, "bob", { types: ["plan_removed"] })).changes).toHaveLength(1);
    // For agents only: people hear that they were assigned, not of the plan.
    const people = await t.run(async (ctx) => [
      (await ctx.db.query("notifications").collect()).map((row) => row.type),
      (await ctx.db.query("activityLog").collect()).filter((row) => PLAN_TYPES.includes(row.type)),
    ]);
    expect(people).toEqual([["assigned", "assigned"], []]);
  });

  it("never says why a teammate is away, and leaves out a change only of that", async () => {
    const { t } = await setup();
    const { items } = await saveTimeOff(t, "admin", [{ member: email("bob"), kind: "sick", startDate: nov(3) }]);
    await saveTimeOff(t, "admin", [{ ref: items[0].timeOffId, kind: "other" }]);
    await saveTimeOff(t, "admin", [{ ref: items[0].timeOffId, endDate: nov(4) }]);
    expect((await changes(t, "admin", { types: PLAN_TYPES })).changes).toHaveLength(3);
    const feed = await changes(t, "alice", { types: PLAN_TYPES });
    expect(feed.changes.map((c) => c.type)).toEqual(["time_off_added", "time_off_changed"]);
    expect(JSON.stringify(feed)).not.toMatch(/sick|"other"/);
    expect((await changes(t, "alice", { cursor: feed.cursor })).changes).toEqual([]);
  });

  it("leaves out the caller's own writing when asked, and survives deleted tasks and people", async () => {
    const { t, open, alice } = await setup();
    await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(2) }], undefined, GROK);
    await savePlan(t, "admin", [{ task: open, member: email("alice"), startDate: nov(3) }], undefined, CLAUDE);
    const own = await changes(t, "admin", { excludeSelf: true, types: PLAN_TYPES }, GROK);
    expect(own.changes).toMatchObject([{ bar: { after: { startDate: nov(3) } } }]);
    await t.run(async (ctx) => {
      await ctx.db.delete(open);
      await ctx.db.delete(alice);
    });
    expect((await changes(t, "admin", { types: ["plan_added"] })).changes).toMatchObject([
      { task: { deleted: true }, bar: { after: { member: "Former member" } } },
      { task: { deleted: true } },
    ]);
  });

  it("pages both logs without losing or repeating a row, whichever is the longer", async () => {
    // More rows than one call examines (300) in one log, a few in the other
    // around the page's end, several of both in the same millisecond.
    for (const longer of ["planLog", "activityLog"] as const) {
      const { t, admin, alice, estimated } = await setup();
      const expected = await t.run(async (ctx) => {
        const titles: string[] = [];
        const segmentId = await ctx.db.insert("planSegments", {
          orgId: ORG, taskId: estimated, userId: alice, startDate: nov(2), endDate: nov(2), createdAt: NOW, updatedAt: NOW, createdBy: admin,
        });
        for (let i = 0; i < 640; i++) {
          const at = NOW - 3_000_000 + Math.floor(i / 4);
          const inPlan = (longer === "planLog") !== (i % 97 === 5 || (i > 296 && i < 304 && i % 2 === 0));
          if (inPlan) {
            await ctx.db.insert("planLog", {
              orgId: ORG, actorId: admin, createdAt: at, type: "plan_added", taskId: estimated, userId: alice,
              segmentId, before: null, after: { userId: alice, startDate: nov(2), endDate: nov(2), minutes: i + 15 },
            });
          } else {
            await ctx.db.insert("activityLog", {
              orgId: ORG, taskId: estimated, userId: admin, createdAt: at, type: "title_changed", metadata: { from: "a", to: `t${i}` },
            } as never);
          }
          titles.push(`${inPlan ? "plan" : "task"} ${i}`);
        }
        return titles;
      });
      for (const limit of [100, 7]) {
        const seen: string[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 200; page++) {
          const feed = await changes(t, "admin", { limit, cursor });
          for (const change of feed.changes) {
            if ("bar" in change && change.bar) seen.push(`plan ${change.bar.after!.minutes! - 15}`);
            else if ("metadata" in change) seen.push(`task ${(change.metadata as { to: string }).to.slice(1)}`);
          }
          cursor = feed.cursor;
          if (!feed.more) break;
        }
        expect(seen).toEqual(expected);
      }
    }
  });

  it("another organization sees none of it", async () => {
    const { t, open } = await setup();
    await savePlan(t, "admin", [{ task: open, startDate: nov(2) }]);
    expect((await changes(t, "other")).changes).toEqual([]);
    expect(OTHER).not.toBe(ORG);
  });
});
