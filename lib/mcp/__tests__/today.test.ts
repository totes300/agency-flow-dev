// `fetch("today")` and `save_today` in the route (docs/prd-my-tasks-journal.md
// §3): what is sent to Convex, and the markdown an agent reads.

import { describe, expect, it } from "vitest";
import { getFunctionName } from "convex/server";
import type { Id, TableNames } from "@/convex/_generated/dataModel";
import { MCP_TOOLS, type McpActionRunner, type McpMutationRunner, type McpQueryRunner, type McpToolContext } from "../registry";
import { renderSaveTasks, renderSaveToday, renderToday, type SaveTodayData, type TodayData } from "../render";
import { parseRef } from "../refs";

const ORIGIN = "https://app.test";
const NOW = Date.UTC(2026, 10, 4, 12);
const ctx = { appOrigin: ORIGIN };
const id = <T extends TableNames>(value: string) => value as Id<T>;

type Row = TodayData["open"]["rows"][number];
const row = (identifier: string, title: string, extra: Partial<Row> = {}): Row => ({
  identifier, title, from: null, by: null, status: "To do", dueDate: null, overdue: false, client: null, minutes: 0, timer: null, news: null, ...extra,
});
const data = (extra: Partial<TodayData> = {}): TodayData => ({
  date: "2026-11-04", timezone: "UTC", open: { rows: [], total: 0 }, done: { rows: [], total: 0 },
  hidden: 0, hiddenDone: 0, trackedMinutes: 0, timer: { state: "idle" }, noteId: null, truncated: false, ...extra,
});

describe("renderToday", () => {
  it("shows the list in order with everything a row of the page says", () => {
    const text = renderToday(
      data({
        open: {
          total: 2,
          rows: [
            row("ARLO-21", "Hero copy", {
              from: "2026-11-03", dueDate: "2026-11-02", overdue: true, client: { name: "Arlow", prefix: "ARL" }, minutes: 95, timer: "running",
              news: {
                headline: "Dana made 2 updates", count: 2, more: false,
                events: [
                  { id: "e1", at: Date.UTC(2026, 10, 4, 8, 5), who: "Dana", did: "added a sub-task", detail: "Footer\n## Not a heading" },
                  { id: "e2", at: Date.UTC(2026, 10, 4, 9), who: "Dana", did: "moved it to Review", detail: null },
                ],
              },
            }),
            row("ARLO-22", "Invoice layout", { by: "Dana Fox" }),
          ],
        },
        done: { total: 1, rows: [row("ARLO-20", "Call the printer", { status: "Done" })] },
        trackedMinutes: 85, noteId: id("n1"), hidden: 2,
      }),
      ctx,
    );
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^## Today · .*2026-11-04/);
    expect(lines[1]).toBe("- 1 of 3 done · 1h 25m tracked");
    expect(text).toContain("- Daily note: ref note:2026-11-04");
    expect(text).toContain("- 2 more on the list are tasks you cannot open");
    expect(text).toContain("### To do, in your order (2)");
    const first = lines.find((l) => l.startsWith("1. "))!;
    expect(first).toContain("[ARLO-21](https://app.test/tasks/ARLO-21) · Hero copy · from ");
    for (const part of ["2026-11-03", "due 2026-11-02 (overdue)", "Arlow", "1h 35m tracked", "timer running", "news: Dana made 2 updates"]) {
      expect(first).toContain(part);
    }
    // Text of others stays on its line, inside a fence.
    expect(text).toContain('Dana added a sub-task: "Footer ## Not a heading"');
    expect(text).toMatch(/user-content\n- [^`]*Footer[^`]*Dana moved it to Review\n`+\n2\. \[ARLO-22\]/);
    expect(text).toContain("Invoice layout · put on today by Dana Fox");
    expect(text).toContain("### Done today (1)\n- [ARLO-20]");
    expect(text).toContain("mark_read");
  });

  it("counts the tasks the caller cannot open, open and done apart", () => {
    const text = renderToday(data({ hidden: 1, hiddenDone: 2 }), ctx);
    expect(text).toContain("- 1 more on the list is a task you cannot open");
    expect(text).toContain("- 2 more done today are tasks you cannot open");
  });

  it("an empty day, and a list longer than it shows", () => {
    expect(renderToday(data(), ctx)).toContain("Nothing on the list yet · 0m tracked");
    expect(renderToday(data(), ctx)).not.toContain("###");
    expect(renderToday(data({ open: { rows: [row("ARLO-1", "A")], total: 140 } }), ctx)).toContain("(139 more not shown.)");
  });
});

describe("renderSaveToday", () => {
  const saved = (extra: Partial<SaveTodayData> = {}): SaveTodayData => ({
    tool: "save_today", date: "2026-11-04", replayed: false, items: [], list: data(), ...extra,
  });

  it("says what changed, then the list", () => {
    const text = renderSaveToday(
      saved({
        items: [
          { identifier: "ARLO-1", title: "New one", action: "created" },
          { identifier: "ARLO-2", title: "Footer", action: "done", openSubtasks: 1, timer: { state: "saved", entryId: id("t1"), minutes: 35, stale: false } },
          { identifier: "ARLO-3", title: "Copy", action: "removed", laterDaysStay: true },
        ],
        ordered: 2,
        list: data({ open: { rows: [row("ARLO-1", "New one")], total: 1 } }),
      }),
      ctx,
    );
    expect(text.split("\n").slice(0, 5)).toEqual([
      "## Saved today",
      "- [ARLO-1](https://app.test/tasks/ARLO-1) · New one · created, on today",
      "- [ARLO-2](https://app.test/tasks/ARLO-2) · Footer · done · 1 sub-task still open · your timer stopped, 35m saved (entry t1)",
      "- [ARLO-3](https://app.test/tasks/ARLO-3) · Copy · removed from today · the days planned after today stay",
      "- order changed: 2 first",
    ]);
    expect(text).toContain("## Today · ");
    expect(text).toContain("1. [ARLO-1]");
  });

  it("a replay says so", () => {
    expect(renderSaveToday(saved({ replayed: true }), ctx)).toContain("Replayed: ");
  });

  it("save_tasks tells what became of the timer too", () => {
    const item = { identifier: "ARLO-2", title: "Footer", action: "updated" as const };
    const line = (timer: NonNullable<SaveTodayData["items"][number]["timer"]>) =>
      renderSaveTasks({ tool: "save_tasks", replayed: false, items: [{ ...item, timer }] }, ctx);
    expect(line({ state: "discarded", reason: "too_short" })).toContain("your timer stopped, nothing saved (under 30 seconds)");
    expect(line({ state: "discarded", reason: "task_missing" })).toContain("your timer stopped, nothing saved (the task has no project)");
    const forgotten = "It ran 8 hours or more, so it may have been left running: if the time is wrong, fix it with save_time_entries (ref + minutes).";
    expect(line({ state: "saved", entryId: id("t1"), minutes: 540, stale: true })).toContain(`9h saved (entry t1). ${forgotten}`);
    expect(line({ state: "saved", entryId: id("t1"), minutes: 35, stale: false })).not.toContain(forgotten);
    expect(line({ state: "left_running", reason: "No cost rate" })).toContain("your timer still runs: No cost rate");
  });
});

describe("the refs", () => {
  it("today is a special ref; note:<date> is a day's note, any other x:y stays an external ref", () => {
    expect(parseRef("today")).toMatchObject({ ok: true, ref: { kind: "special", name: "today" } });
    expect(parseRef("TODAY")).toMatchObject({ ok: true, ref: { kind: "key" } });
    expect(parseRef("note:2026-10-20")).toMatchObject({ ok: true, ref: { kind: "daily_note", date: "2026-10-20" } });
    expect(parseRef("note:abc")).toMatchObject({ ok: true, ref: { kind: "external", ref: "note:abc" } });
  });
});

describe("the tools", () => {
  const tool = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;
  function fake(reply: unknown) {
    const calls: { name: string; args: unknown }[] = [];
    const run = async (fn: unknown, args: unknown) => {
      calls.push({ name: getFunctionName(fn as never), args });
      return reply;
    };
    const context: McpToolContext = {
      runQuery: run as McpQueryRunner, runMutation: run as McpMutationRunner, runAction: run as McpActionRunner,
      appOrigin: ORIGIN, now: () => NOW, clientName: async () => "Claude",
    };
    return { context, calls };
  }

  it('fetch("today") runs mcp/fetch:today with the clock', async () => {
    const { context, calls } = fake(data());
    const result = await tool("fetch").execute({ refs: ["today"] }, context);
    expect(result).toMatchObject({ isError: false, text: expect.stringContaining("## Today · ") });
    expect(calls).toEqual([{ name: "mcp/fetch:today", args: { now: NOW } }]);
  });

  it("save_today passes its lists through; a foreign link never reaches Convex", async () => {
    const { context, calls } = fake({ tool: "save_today", date: "2026-11-04", items: [], replayed: false, list: data() });
    const input = { create: ["New one"], add: ["ARLO-1"], order: ["ARLO-1"], idempotencyKey: "k" };
    expect((await tool("save_today").execute(input, context)).isError).toBe(false);
    expect(calls).toEqual([{ name: "mcp/write:saveToday", args: { ...input, clientName: "Claude" } }]);
    const bad = await tool("save_today").execute({ done: ["https://evil.test/tasks/ARLO-1"] }, context);
    expect(bad).toMatchObject({ isError: true, text: expect.stringMatching(/^Error: done 1: .* is not an Agency Flow link/) });
    expect(calls).toHaveLength(1);
  });
});
