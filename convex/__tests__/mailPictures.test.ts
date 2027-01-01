/// <reference types="vite/client" />
// @vitest-environment node
//
// A picture of an email (docs/mail/pictures.ts): an agent uploads it, says
// which email and place it is from, and whoever reads the email sees it there.
import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { AuthContext } from "../lib/auth";
import { attachFile } from "../lib/mcpFiles";
import type { McpAuthContext } from "../lib/mcpAuth";
import { storeEmails } from "../docs/mail/store";
import { createDoc, ensureCallsPage } from "../docs/write";
import schema from "../schema";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");
const AT = Date.parse("2025-12-01T09:00:00Z");
const BANNER = "Hi Adam,\n\nThe button is too small:\n\n[image: image.png]\n\nNora";

async function world() {
  const w = await billingWorld(convexTest({ schema, modules } as never));
  const t = w.t as TestConvex<typeof schema>;
  const { projectId, taskId } = await addProject(w, {});
  const { taskId: otherTask } = await addProject(w, {});
  const auth = { userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: null as never, clientId: "grok" } as unknown as McpAuthContext;
  const place = { kind: "project" as const, projectId };
  const [banner, plain] = await t.run(async (ctx) => {
    await ctx.db.patch(taskId, { identifier: "FERN-17" });
    await ctx.db.patch(otherTask, { identifier: "BETA-1" });
    const docId = await createDoc(ctx, auth as AuthContext, { place, parentDocId: await ensureCallsPage(ctx, auth as AuthContext, place), title: "The banner" });
    const stored = await storeEmails(ctx, auth as AuthContext, (await ctx.db.get(docId))!, [
      { externalId: "m1", from: "Nora <nora@bakery.test>", at: AT, text: BANNER },
      { externalId: "m2", from: "Nora <nora@bakery.test>", at: AT + 3_600_000, text: "The photo is attached. Please use it on the start page." },
    ]);
    await ctx.db.insert("docTasks", { orgId: ORG_ID, docId, taskId, messageId: stored[0].messageId, createdBy: w.userId, createdAt: AT });
    return stored.map(({ messageId }) => messageId);
  });
  const attach = (bytes: string, picture?: { email: string; inText?: number }, { ref = "FERN-17", mimeType = "image/png" } = {}) =>
    t.run(async (ctx) => await attachFile(ctx, auth, ref, { kind: "inline", storageId: await ctx.storage.store(new Blob([bytes])), fileName: "banner.png", mimeType }, AT, picture));
  const see = async (messageId: typeof banner, as = asAdmin(w)) =>
    (await as.query(api.docs.mail.queries.text, { messageId }))?.map((part) => (part.type === "picture" ? `${part.name}${part.below ? " below" : ""}` : part.type === "missing" ? `no ${part.name}` : "words"));
  return { w, t, banner, plain, taskId, attach, see };
}

describe("a picture of an email", () => {
  it("shows where it stood once it is uploaded, and is a file of the task too", async () => {
    const { w, banner, taskId, attach, see } = await world();
    expect(await see(banner)).toEqual(["words", "no image.png", "words"]);
    expect(await attach("one", { email: "m1", inText: 1 })).toMatchObject({ email: { from: "Nora", at: AT, inText: true } });
    expect(await see(banner)).toEqual(["words", "banner.png", "words"]);
    const files = await asAdmin(w).query(api.attachments.byTask, { taskId });
    expect(files).toMatchObject([{ fileName: "banner.png" }]);
    await asAdmin(w).mutation(api.attachments.remove, { id: files[0]._id });
    expect(await see(banner)).toEqual(["words", "no image.png", "words"]);
  });

  it("shows under the words when it had no place in them, and once however often it came", async () => {
    const { plain, attach, see } = await world();
    await attach("photo", { email: "m2" });
    await attach("photo", { email: "m2" });
    await attach("other photo", { email: "m2" });
    expect(await see(plain)).toEqual(["words", "banner.png below", "banner.png below"]);
  });

  it("is one file of the task when it comes again, also if it came without its email first", async () => {
    const { t, banner, attach, see } = await world();
    const first = await attach("one");
    expect(await see(banner)).toEqual(["words", "no image.png", "words"]);
    for (let i = 0; i < 2; i++) expect((await attach("one", { email: "m1", inText: 1 })).attachmentId).toBe(first.attachmentId);
    expect(await see(banner)).toEqual(["words", "banner.png", "words"]);
    expect(await t.run(async (ctx) => [(await ctx.db.query("attachments").collect()).length, (await ctx.db.system.query("_storage").collect()).length])).toEqual([1, 1]);
  });

  it("is never put somewhere by guessing", async () => {
    const { t, banner, attach, see } = await world();
    await expect(attach("x", { email: "m1" })).rejects.toThrow(/1 "image.png".*Say with inText/);
    await expect(attach("x", { email: "m1", inText: 2 })).rejects.toThrow(/Say with inText/);
    await expect(attach("x", { email: "m2", inText: 1 })).rejects.toThrow(/Leave inText out/);
    await expect(attach("x", { email: "nope" })).rejects.toThrow(/No email of this task has the id "nope"/);
    await expect(attach("x", { email: "m1", inText: 1 }, { ref: "BETA-1" })).rejects.toThrow(/No email of this task/);
    await expect(attach("x", { email: "m1", inText: 1 }, { mimeType: "application/pdf" })).rejects.toThrow(/for pictures/);
    expect(await t.run(async (ctx) => (await ctx.db.query("attachments").collect()).length)).toBe(0);
    await attach("a file of the task alone");
    expect(await see(banner)).toEqual(["words", "no image.png", "words"]);
  });

  it("is seen by nobody who may not read the email", async () => {
    const { w, banner, attach, see } = await world();
    await attach("one", { email: "m1", inText: 1 });
    expect(await see(banner, asMember(w))).toBeUndefined();
  });
});
