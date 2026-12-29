import { v } from "convex/values";
import { internal } from "../_generated/api";
import { httpAction, internalMutation } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { inScope, liveOf, startRun } from "./engine";
import { REQUEST_PREFIX } from "./model";
import { loadSubject, orgDay } from "./subject";

/**
 * Something outside starts a workflow by calling its own address. The address
 * is the secret: whoever has it can start the workflow, so an admin can get a
 * new one. The last request is kept as the sample the editor offers fields from.
 */

export const REQUEST_PATH = "/workflow/";
const BODY_BYTES_MAX = 64_000;
const FIELDS_MAX = 100;
const VALUE_MAX = 2_000;
const DEPTH_MAX = 6;
const MINUTE = 60_000;
const PER_MINUTE_MAX = 60;

type Field = { key: string; value: string };

/** `{ customer: { name: "Anna" } }` as `data.customer.name`; what cannot be named in a text is left out. */
export function fieldsOf(body: object): Field[] {
  const fields: Field[] = [];
  const visit = (value: unknown, path: string, depth: number): void => {
    if (fields.length >= FIELDS_MAX || value === null || value === undefined) return;
    if (typeof value !== "object") {
      fields.push({ key: path, value: String(value).slice(0, VALUE_MAX) });
      return;
    }
    if (depth === DEPTH_MAX) return;
    for (const [name, inner] of Object.entries(value)) if (/^[A-Za-z0-9_-]{1,64}$/.test(name)) visit(inner, path === REQUEST_PREFIX ? path + name : `${path}.${name}`, depth + 1);
  };
  visit(body, REQUEST_PREFIX, 0);
  return fields;
}

const answer = (status: number, body: object): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const receive = httpAction(async (ctx, request) => {
  const token = new URL(request.url).pathname.slice(REQUEST_PATH.length);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > BODY_BYTES_MAX) return answer(413, { error: "Send at most 64 KB." });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(400, { error: "Send JSON." });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return answer(400, { error: 'Send a JSON object, for example {"name": "Anna"}.' });
  const result = await ctx.runMutation(internal.workflows.request.start, { token, data: fieldsOf(body), key: request.headers.get("Idempotency-Key")?.slice(0, 200) ?? crypto.randomUUID() });
  if (result === "unknown") return answer(404, { error: "There is no workflow at this address." });
  if (result === "busy") return answer(429, { error: `Send at most ${PER_MINUTE_MAX} requests a minute.` });
  return answer(200, { started: result === "started" });
});

const dataValidator = v.array(v.object({ key: v.string(), value: v.string() }));

/** Keeps the request as the sample, unless it has no fields to offer, and starts the workflow when it is on. */
export const start = internalMutation({
  args: { token: v.string(), data: dataValidator, key: v.string() },
  returns: v.union(v.literal("started"), v.literal("kept"), v.literal("busy"), v.literal("unknown")),
  handler: async (ctx, { token, data, key }) => {
    const hook = await ctx.db
      .query("workflowHooks")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    const workflow = hook && (await ctx.db.get(hook.workflowId));
    if (!hook || !workflow || workflow.deletedAt) return "unknown";
    const now = Date.now();
    const isSameMinute = now - hook.minuteAt < MINUTE;
    if (isSameMinute && hook.count >= PER_MINUTE_MAX) return "busy";
    await ctx.db.patch(hook._id, { ...(data.length > 0 || !hook.sample?.length ? { sample: data, receivedAt: now } : {}), minuteAt: isSameMinute ? hook.minuteAt : now, count: isSameMinute ? hook.count + 1 : 1 });
    const live = await liveOf(ctx, workflow._id);
    if (live?.trigger.type !== "request") return "kept";
    const subject = await loadSubject(ctx, workflow.orgId, { kind: "request", id: key, data }, await orgDay(ctx, workflow.orgId, now));
    if (typeof subject === "string" || !inScope(live.trigger, subject)) return "kept";
    return (await startRun(ctx, live, subject, `request:${key}`, [])) ? "started" : "kept";
  },
});

/** Its address; called again, a new one, and the old one stops. */
export const saveHook = internalMutation({
  args: { workflowId: v.id("workflows"), token: v.string() },
  returns: v.null(),
  handler: async (ctx, { workflowId, token }) => {
    const auth = await requireAdmin(ctx);
    const workflow = await ctx.db.get(workflowId);
    if (!workflow || workflow.orgId !== auth.orgId || workflow.deletedAt) return null;
    const hook = await ctx.db
      .query("workflowHooks")
      .withIndex("by_workflowId", (q) => q.eq("workflowId", workflowId))
      .unique();
    if (hook) await ctx.db.patch(hook._id, { token });
    else await ctx.db.insert("workflowHooks", { orgId: auth.orgId, workflowId, token, minuteAt: 0, count: 0 });
    return null;
  },
});

