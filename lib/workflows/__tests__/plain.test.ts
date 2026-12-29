import { describe, expect, it } from "vitest";
import type { Id } from "@/convex/_generated/dataModel";
import { sameContent, unknownFields, type Definition, type Step, type Trigger } from "@/convex/workflows/model";
import { fromPlain, toPlain, type Names } from "@/convex/workflows/plain";
import { renderWorkflows } from "@/lib/mcp/workflow-render";
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates";

// Here and not in convex/: the Convex type check does not know the paths that templates and the guide import by.

const row = (id: string, name: string, ...more: string[]) => ({ id, name, keys: [name, ...more] });
const GONE = "k57aaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NAMES: Names = { statuses: [row("st1", "In review")], projects: [row("p1", "ARLO")], clients: [row("c1", "client:KONV")], members: [row("u1", "alice@flow.test")], labels: [row("l1", "Bug")] };
const again = (definition: Definition) => fromPlain(NAMES, JSON.parse(JSON.stringify(toPlain(NAMES, definition))), definition);

describe("the format", () => {
  it.each(WORKFLOW_TEMPLATES)("reads and writes “$name” back as it was", ({ make }) => {
    const definition = make([{ _id: "st1" as Id<"statuses">, name: "In review", category: "started", archived: false }]);
    const back = again(definition);
    expect(back).toEqual(definition);
    expect(sameContent(back, definition)).toBe(true);
  });

  it("keeps every kind of condition, both ways of an if, and what each step changes", () => {
    const definition: Definition = {
      trigger: {
        type: "task.stays", in: [{ kind: "status", statusId: "st1" as Id<"statuses"> }, { kind: "category", category: "started" }], days: 3, subtasks: true, repeat: { mode: "afterDays", days: 7 },
        scope: {
          join: "any",
          items: [
            { kind: "choice", field: "client", op: "in", values: ["c1"] },
            { kind: "choice", field: "label", op: "notIn", values: ["l1"] },
            { kind: "choice", field: "priority", op: "in", values: ["1", "0"] },
            { kind: "choice", field: "category", op: "in", values: ["started"] },
            { kind: "filled", field: "dueDate", filled: false },
            { kind: "title", contains: "x" },
            { kind: "daysLate", op: "lessThan", days: 4 },
            { kind: "dueWithin", days: 2 },
            { kind: "request", field: "data.a.b", op: "isNot", value: "" },
            { kind: "request", field: "data.c", op: "filled", value: "" },
          ],
        },
      },
      steps: [
        { id: "a", parentId: null, branch: null, type: "if", conditions: { join: "all", items: [{ kind: "unchanged" }] } },
        { id: "b", parentId: "a", branch: "yes", type: "changeTask", change: { field: "status", statusId: "st1" as Id<"statuses"> } },
        { id: "c", parentId: "a", branch: "yes", type: "changeTask", change: { field: "priority", priority: 2 } },
        { id: "d", parentId: "a", branch: "no", type: "changeTask", change: { field: "assignee", userId: "u1" as Id<"users"> } },
        { id: "e", parentId: null, branch: null, type: "wait", amount: 5, unit: "hours" },
        { id: "f", parentId: null, branch: null, type: "stop" },
      ],
    };
    expect(again(definition)).toEqual(definition);
  });

  it("keeps a half done draft and a record that is gone, and never guesses between two of one name", () => {
    const names: Names = { ...NAMES, members: [row("u1", "a@x.test", "Anna"), row("u2", "b@x.test", "Anna")], clients: [row("c1", "client:KONV"), row("c2", "client:KONV")] };
    const to = (userId: string) => ({ kind: "user" as const, userId: userId as Id<"users"> });
    const definition: Definition = {
      trigger: { type: "task.status", to: [], scope: { join: "all", items: [{ kind: "choice", field: "client", op: "in", values: ["c2"] }, { kind: "choice", field: "label", op: "in", values: [] }] }, subtasks: false, repeat: { mode: "every" } },
      steps: [{ id: "a", parentId: null, branch: null, type: "inbox", to: to(GONE), text: "" }, { id: "b", parentId: null, branch: null, type: "today", to: to("u2") }],
    };
    expect(fromPlain(names, toPlain(names, definition), definition)).toEqual(definition);
    const today = (who: string) => fromPlain(names, { steps: [{ type: "today", to: who }] }, { trigger: null, steps: [] }).steps;
    expect(today("b@x.test")).toMatchObject([{ to: to("u2") }]);
    expect(() => today("Anna")).toThrow("more than one member");
    expect(() => today(GONE)).toThrow("There is no member");
  });

  const guide = renderWorkflows({ workflows: [], timezone: "UTC", connections: { slack: null, email: null } }, { appOrigin: "https://flow.test" });

  it("takes every trigger the guide shows", () => {
    const shown = [...guide.slice(0, guide.indexOf("- steps, in order")).matchAll(/\{"type": .*?\}/g)].map(([text]) => JSON.parse(text) as { type: Trigger["type"] });
    for (const trigger of shown) expect(fromPlain(NAMES, { trigger, steps: [] }, { trigger: null, steps: [] }).trigger?.type).toBe(trigger.type);
    // A new trigger does not compile here until it is listed, and then has to be in the guide.
    const kinds: Record<Trigger["type"], true> = { "task.status": true, "task.created": true, "task.priority": true, "task.stays": true, "task.late": true, "invoice.late": true, "invoice.paid": true, "retainer.used": true, "client.created": true, "time.missing": true, clock: true, request: true };
    expect(new Set(shown.map(({ type }) => type))).toEqual(new Set(Object.keys(kinds)));
  });

  it("names every kind of step in the guide, and its example can be saved", () => {
    const kinds: Record<Step["type"], true> = { inbox: true, email: true, slack: true, comment: true, today: true, createTask: true, changeTask: true, wait: true, onlyIf: true, if: true, stop: true };
    for (const kind of Object.keys(kinds)) expect(guide).toContain(`{"type": "${kind}"`);
    const [, example] = /^- Example: (.*)$/m.exec(guide)!;
    const slack = { ok: true as const, channels: [{ id: "C1", name: "team", isPrivate: false, isShared: false }] };
    const { trigger, steps } = fromPlain(NAMES, JSON.parse(example), { trigger: null, steps: [] }, slack);
    expect(steps.flatMap((step) => ("text" in step ? unknownFields(step.text, { trigger, steps }, step) : []))).toEqual([]);
  });
});
