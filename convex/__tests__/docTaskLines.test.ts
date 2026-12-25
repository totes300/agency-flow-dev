/// <reference types="vite/client" />
// @vitest-environment node
//
// An agent makes a task from a checkbox of a page: the line becomes that task
// (docs/prd-docs.md §4, §6), so nobody is offered to make it a second time.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { bodyOf } from "../docs/write";
import { ORG_ID, addProject, billingWorld } from "./helpers/billingWorld";
import { connectMembers } from "./helpers/mcpConnections";

const modules = import.meta.glob("../**/*.*s");
const REF = "granola:k";

async function world(markdown: string) {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId } = await addProject(w, { teamMembers: [w.memberId] });
  await w.t.run((ctx) => connectMembers(ctx, ["client_grok"]));
  const agent = w.t.withIdentity({ subject: "user_admin", issuer: "https://clerk.test", client_id: "client_grok", org_id: ORG_ID });
  const saved = await agent.mutation(api.mcp.write.saveDocs, { items: [{ title: "Call", project: projectId, externalRefs: [REF], markdown }], clientName: "Grok Bot" });
  const docId = saved.items[0].docId as Id<"docs">;
  const make = async (title: string, quote?: string, ref = `${REF}#1`) =>
    (await agent.mutation(api.mcp.write.saveTasks, { items: [{ title, project: projectId, externalRefs: [ref], source: { ref: REF, quote } }], clientName: "Grok Bot" })).items[0];
  /** Each checkbox as [its words, whether it is a task]. */
  const lines = () =>
    w.t.run(async (ctx) => {
      const found: [string, boolean][] = [];
      const walk = (node: { type: string; attrs?: { taskId?: string }; text?: string; content?: never[] }): string => {
        const inside = (node.content ?? []).map(walk);
        if (node.type === "taskItem") found.push([inside[0], !!node.attrs?.taskId]);
        return node.text ?? inside.join("");
      };
      walk(JSON.parse((await bodyOf(ctx, docId))!.content));
      return found;
    });
  return { ...w, docId, make, lines };
}

describe("a checkbox an agent made a task from", () => {
  it("becomes the task, and the others stay checkboxes", async () => {
    const w = await world("- [ ] Send the photos\n- [ ] Call Bob");
    await w.make("Send photos to Laura", "send the  photos");
    expect(await w.lines()).toEqual([["", true], ["Call Bob", false]]);
  });

  it("is found by the task's title when no words are given", async () => {
    const w = await world("- [ ] Call Bob");
    await w.make("Call Bob");
    expect(await w.lines()).toEqual([["", true]]);
  });

  it("is not changed again by a second run, nor when a person made it a plain line", async () => {
    const w = await world("- [ ] Call Bob");
    await w.make("Call Bob");
    const version = () => w.t.run(async (ctx) => (await bodyOf(ctx, w.docId))!.version);
    const before = await version();
    expect((await w.make("Call Bob")).action).toBe("unchanged");
    expect(await version()).toBe(before);
  });

  it("stays when two lines say the same, when it is done, or when it only resembles the words", async () => {
    const markdown = "- [ ] Call Bob\n- [ ] Call Bob\n- [x] Send photos\n- [ ] Book the studio today";
    const w = await world(markdown);
    const before = await w.lines();
    await w.make("Call Bob", undefined, "granola:k#1");
    await w.make("Send photos", undefined, "granola:k#2");
    await w.make("Book the studio", undefined, "granola:k#3");
    expect(await w.lines()).toEqual(before);
  });
});
