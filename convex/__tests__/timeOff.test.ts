// @vitest-environment edge-runtime
//
// Time off (docs/prd-planner-v3.md §2-4): who may write what, what a member
// may know about a colleague's day off, the overview's numbers, the log.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { visibleKind } from "../lib/timeOffVisibility";
import type { TimeOffKind } from "../lib/validators";
import { as, nov, planWorld, storedLog, storedPieces, type Caller } from "./helpers/planWorld";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

type Input = {
  id?: Id<"timeOff">;
  userId: Id<"users"> | null;
  kind: TimeOffKind;
  name?: string;
  startDate: string;
  endDate: string;
};
const save = (t: T, caller: Caller, input: Input) => as(t, caller).mutation(api.timeOff.save, input);
const remove = (t: T, caller: Caller, id: Id<"timeOff">) => as(t, caller).mutation(api.timeOff.remove, { id });
const range = (from: number, to: number = from) => ({ startDate: nov(from), endDate: nov(to) });
const stored = (t: T) => t.run(async (ctx) => await ctx.db.query("timeOff").collect());

describe("who may write time off", () => {
  it("a member for themselves; an admin for anyone and for everyone", async () => {
    const t = createT();
    const w = await planWorld(t);
    const hers = await save(t, "alice", { userId: w.alice, kind: "vacation", ...range(2, 4) });
    await save(t, "alice", { id: hers, userId: w.alice, kind: "other", ...range(2, 5) });
    const his = await save(t, "admin", { userId: w.bob, kind: "sick", ...range(2) });
    const holiday = await save(t, "admin", { userId: null, kind: "holiday", name: " All Saints ", ...range(3) });
    expect(await stored(t)).toMatchObject([
      { userId: w.alice, kind: "other", ...range(2, 5), createdBy: w.alice },
      { userId: w.bob, kind: "sick", createdBy: w.admin },
      { kind: "holiday", name: "All Saints" },
    ]);

    const OWN = "You can only manage your own time off";
    const HOLIDAYS = "Only admins can manage public holidays";
    await expect(save(t, "alice", { userId: w.bob, kind: "vacation", ...range(9) })).rejects.toThrow(OWN);
    await expect(save(t, "alice", { userId: null, kind: "holiday", ...range(9) })).rejects.toThrow(HOLIDAYS);
    await expect(save(t, "alice", { id: his, userId: w.alice, kind: "vacation", ...range(9) })).rejects.toThrow(OWN);
    await expect(save(t, "alice", { id: hers, userId: w.bob, kind: "vacation", ...range(9) })).rejects.toThrow(OWN);
    await expect(save(t, "alice", { id: hers, userId: null, kind: "holiday", ...range(9) })).rejects.toThrow(HOLIDAYS);
    await expect(remove(t, "alice", his)).rejects.toThrow(OWN);
    await expect(remove(t, "alice", holiday)).rejects.toThrow(HOLIDAYS);
    expect(await stored(t)).toHaveLength(3);

    await remove(t, "alice", hers);
    await remove(t, "admin", his);
    await remove(t, "admin", holiday);
    expect(await stored(t)).toEqual([]);
  });

  it("another organization sees and touches nothing; its people have no time off here", async () => {
    const t = createT();
    const w = await planWorld(t);
    const id = await save(t, "alice", { userId: w.alice, kind: "vacation", ...range(2) });
    await expect(save(t, "other", { id, userId: w.other, kind: "vacation", ...range(2) })).rejects.toThrow("Time off not found");
    await expect(remove(t, "other", id)).rejects.toThrow("Time off not found");
    await expect(save(t, "admin", { userId: w.other, kind: "vacation", ...range(2) })).rejects.toThrow("not a member");
    await expect(save(t, "admin", { userId: w.robot, kind: "vacation", ...range(2) })).rejects.toThrow("is an agent");
    expect(await as(t, "other").query(api.timeOff.list, range(1, 30))).toEqual([]);
    const overview = await as(t, "other").query(api.timeOff.overview, { year: 2026, fromDate: nov(1) });
    expect(overview.people.map((p) => p.user._id)).toEqual([w.other]);
    expect(overview.people[0].entries).toEqual([]);
  });

  it("a holiday is for everyone and nothing else is; only it has a name; 366 days at most", async () => {
    const t = createT();
    const w = await planWorld(t);
    await expect(save(t, "admin", { userId: null, kind: "vacation", ...range(2) })).rejects.toThrow("is a public holiday");
    await expect(save(t, "admin", { userId: w.alice, kind: "holiday", ...range(2) })).rejects.toThrow("for everyone");
    await expect(save(t, "admin", { userId: w.alice, kind: "other", name: "Dentist", ...range(2) })).rejects.toThrow("Only a public holiday");
    await expect(save(t, "admin", { userId: null, kind: "holiday", name: "x".repeat(101), ...range(2) })).rejects.toThrow("100 characters");
    await expect(save(t, "admin", { userId: w.alice, kind: "other", ...range(3), endDate: nov(2) })).rejects.toThrow("on or after");
    await expect(
      save(t, "admin", { userId: w.alice, kind: "other", startDate: "2026-01-01", endDate: "2027-01-02" }),
    ).rejects.toThrow("at most 366 days");
    // An empty name clears it; left out it stays.
    const id = await save(t, "admin", { userId: null, kind: "holiday", name: "Party", ...range(2) });
    await save(t, "admin", { id, userId: null, kind: "holiday", ...range(3) });
    expect((await stored(t))[0]).toMatchObject({ name: "Party", ...range(3) });
    await save(t, "admin", { id, userId: null, kind: "holiday", name: "", ...range(3) });
    expect((await stored(t))[0].name).toBeUndefined();
  });

  it("the pieces on those days keep their totals", async () => {
    const t = createT();
    const w = await planWorld(t);
    await as(t, "admin").mutation(api.planner.applyPlan, {
      ops: [{ op: "add", taskId: w.open, userId: w.alice, ...range(2, 4), minutes: 360 }],
    });
    await save(t, "alice", { userId: w.alice, kind: "vacation", ...range(3) });
    expect(await storedPieces(t)).toEqual([{ userId: w.alice, ...range(2, 4), minutes: 360 }]);
  });
});

describe("sick is private", () => {
  async function sickWeek(t: T) {
    const w = await planWorld(t);
    await save(t, "alice", { userId: w.alice, kind: "sick", ...range(2) });
    await save(t, "alice", { userId: w.alice, kind: "other", ...range(3) });
    await save(t, "alice", { userId: w.alice, kind: "vacation", ...range(4) });
    await save(t, "admin", { userId: null, kind: "holiday", name: "Party", ...range(5) });
    return w;
  }

  it("list: the person and admins read the kind, a colleague reads off for sick and other", async () => {
    const t = createT();
    const w = await sickWeek(t);
    const read = async (caller: Caller) => await as(t, caller).query(api.timeOff.list, range(1, 30));
    const kinds = async (caller: Caller) => (await read(caller)).map((e) => e.kind);
    expect(await kinds("alice")).toEqual(["sick", "other", "vacation", "holiday"]);
    expect(await kinds("admin")).toEqual(["sick", "other", "vacation", "holiday"]);
    expect(await kinds("bob")).toEqual(["off", "off", "vacation", "holiday"]);
    expect((await read("alice")).map((e) => [e.mine, e.canEdit])).toEqual([[true, true], [true, true], [true, true], [false, false]]);
    expect((await read("bob")).every((e) => !e.mine && !e.canEdit)).toBe(true);
    expect((await read("admin")).every((e) => !e.mine && e.canEdit)).toBe(true);
    expect((await read("bob"))[3]).toMatchObject({ userId: null, name: "Party" });
    expect((await read("bob"))[0]).toEqual({
      _id: expect.any(String), userId: w.alice, kind: "off", name: null, ...range(2), mine: false, canEdit: false,
    });
  });

  it("no query a colleague can call says sick, and neither does a refusal", async () => {
    const t = createT();
    const w = await sickWeek(t);
    await as(t, "admin").mutation(api.planner.applyPlan, {
      ops: [{ op: "add", taskId: w.open, userId: w.alice, ...range(2, 5), minutes: 60 }],
    });
    const bob = as(t, "bob");
    const [first] = await bob.query(api.timeOff.list, range(2));
    const answers = [
      await bob.query(api.timeOff.list, range(1, 30)),
      await bob.query(api.timeOff.overview, { year: 2026, fromDate: nov(1) }),
      await bob.query(api.planner.weekGrid, range(1, 30)),
      await bob.query(api.planner.taskSegments, { taskId: w.open }),
      await bob.query(api.planner.planStats, {}),
    ];
    expect(JSON.stringify(answers)).not.toMatch(/sick|"other"/);
    for (const attempt of [remove(t, "bob", first._id), save(t, "bob", { id: first._id, userId: w.bob, kind: "holiday", ...range(2) })]) {
      const message = await attempt.then(() => "", (error: Error) => error.message);
      expect(message).toContain("your own time off");
      expect(message).not.toMatch(/sick/);
    }
  });

  it("a coworker agent sees what its person sees", async () => {
    const t = createT();
    const w = await planWorld(t);
    const person = await t.run(async (ctx) => (await ctx.db.get(w.alice))!);
    const agent = { id: "coworker" as Id<"coworkers">, person };
    const entry = { userId: w.alice, kind: "sick" as const };
    expect(visibleKind({ isAdmin: false, userId: w.robot, agent }, entry)).toBe("sick");
    expect(visibleKind({ isAdmin: false, userId: w.robot, agent }, { userId: w.bob, kind: "sick" })).toBe("off");
    expect(visibleKind({ isAdmin: true, userId: w.robot, agent }, { userId: w.bob, kind: "sick" })).toBe("sick");
  });
});

describe("overview", () => {
  it("everybody by name with vacation days of the year and what is ahead", async () => {
    const t = createT();
    const w = await planWorld(t);
    await save(t, "alice", { userId: w.alice, kind: "vacation", startDate: "2026-03-02", endDate: "2026-03-03" });
    await save(t, "alice", { userId: w.alice, kind: "vacation", startDate: "2026-12-28", endDate: "2027-01-05" });
    await save(t, "alice", { userId: w.alice, kind: "sick", ...range(2, 3) });
    await save(t, "admin", { userId: null, kind: "holiday", name: "New Year", startDate: "2027-01-01", endDate: "2027-01-01" });
    const read = (caller: Caller, year: number, fromDate: string) =>
      as(t, caller).query(api.timeOff.overview, { year, fromDate });

    const bob = await read("bob", 2026, nov(3));
    expect(bob.people.map((p) => [p.user.name, p.vacationDays, p.canEdit])).toEqual([
      ["Admin", 0, false], ["Alice", 6, false], ["Bob", 0, true],
    ]);
    // The one that ends today is still there, the one in March is not.
    expect(bob.people[1].entries.map((e) => e.startDate)).toEqual([nov(2), "2026-12-28"]);
    expect(bob.everyone).toMatchObject({ canEdit: false, entries: [{ name: "New Year" }] });

    const admin = await read("admin", 2027, nov(4));
    expect(admin.people.find((p) => p.user._id === w.alice)).toMatchObject({ vacationDays: 2, canEdit: true });
    expect(admin.people[1].entries.map((e) => e.startDate)).toEqual(["2026-12-28"]);
    expect(admin.everyone.canEdit).toBe(true);
    await expect(read("admin", 26, nov(1))).rejects.toThrow("Invalid year");
  });
});

describe("the log", () => {
  it("keeps the real kind, a row per change, and none when nothing changed", async () => {
    const t = createT();
    const w = await planWorld(t);
    const id = await save(t, "alice", { userId: w.alice, kind: "sick", ...range(2) });
    await save(t, "alice", { id, userId: w.alice, kind: "sick", ...range(2) });
    await save(t, "admin", { id, userId: w.alice, kind: "vacation", ...range(2, 3) });
    await remove(t, "alice", id);
    const sick = { userId: w.alice, kind: "sick", name: null, ...range(2) };
    const vacation = { ...sick, kind: "vacation", endDate: nov(3) };
    expect(await storedLog(t)).toMatchObject([
      { type: "time_off_added", timeOffId: id, actorId: w.alice, userId: w.alice, before: null, after: sick },
      { type: "time_off_changed", timeOffId: id, actorId: w.admin, before: sick, after: vacation },
      { type: "time_off_removed", timeOffId: id, actorId: w.alice, before: vacation, after: null },
    ]);
  });

  it("undoing a removal is a save again", async () => {
    const t = createT();
    await planWorld(t);
    const id = await save(t, "admin", { userId: null, kind: "holiday", name: "Party", ...range(5) });
    const [entry] = await as(t, "admin").query(api.timeOff.list, range(5));
    await remove(t, "admin", id);
    await save(t, "admin", { userId: entry.userId, kind: "holiday", name: entry.name ?? undefined, ...range(5) });
    expect(await stored(t)).toMatchObject([{ kind: "holiday", name: "Party", ...range(5) }]);
  });
});
