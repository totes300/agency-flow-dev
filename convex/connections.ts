import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireAdmin, validateStringLength } from "./lib/auth";
import { buildKeyMask, decryptSecret, encryptSecret, SecretCryptoUnavailableError } from "./lib/secretCrypto";
import { appOrigin } from "./webhooks";
import { connectionKindValidator, isEmailAddress, type ConnectionKind } from "./workflows/model";
import { senderOf, checkResend, finishSlackInstall, revokeSlack, sendEmail, sendSlack, slackChannels, SLACK_SCOPES, UNREADABLE, type Outcome, type SlackChannel } from "./workflows/providers";

/**
 * The org's Slack workspace and email account (docs/prd-workflows.md M7, M8):
 * one of each, connected by an admin in Settings, Integrations. The token or key
 * is stored encrypted and never returned; only actions read it, to send.
 */

const STATE_TTL_MS = 10 * 60_000;
const NAME_MAX = 100;

export async function connectionOf(ctx: QueryCtx | MutationCtx, orgId: string, kind: ConnectionKind): Promise<Doc<"connections"> | null> {
  return await ctx.db
    .query("connections")
    .withIndex("by_orgId_kind", (q) => q.eq("orgId", orgId).eq("kind", kind))
    .unique();
}

/** It stopped working. A new one, connected while a call with the old one was on its way, stays as it is. */
export async function markBroken(ctx: MutationCtx, orgId: string, kind: ConnectionKind, connectedAt: number | undefined, problem: string): Promise<void> {
  const connection = await connectionOf(ctx, orgId, kind);
  if (connection?.connectedAt === connectedAt) await ctx.db.patch(connection!._id, { problem });
}

/** Why nothing can be sent through it, or null. */
export async function connectionProblem(ctx: QueryCtx | MutationCtx, orgId: string, kind: ConnectionKind): Promise<string | null> {
  const connection = await connectionOf(ctx, orgId, kind);
  const name = kind === "slack" ? "Slack" : "Email";
  if (!connection) return `${name} is not connected. Connect it in Settings, Integrations`;
  return connection.problem ? `${name} does not work any more. Connect it again in Settings, Integrations` : null;
}

/** Null when this server cannot read it any more. */
const readSecret = (ciphertext: string): Promise<string | null> => decryptSecret(ciphertext).catch(() => null);

/** The app's own Slack credentials; without them Slack cannot be offered. */
function slackApp(): { clientId: string; clientSecret: string; redirectUri: string } | null {
  const { SLACK_CLIENT_ID: clientId, SLACK_CLIENT_SECRET: clientSecret } = process.env;
  const origin = appOrigin();
  return clientId && clientSecret && origin ? { clientId, clientSecret, redirectUri: `${origin}/settings/slack` } : null;
}

export const get = query({
  args: {},
  handler: async (ctx) => {
    const auth = await requireAdmin(ctx);
    const about = async (kind: ConnectionKind) => {
      const row = await connectionOf(ctx, auth.orgId, kind);
      if (!row) return null;
      const by = await ctx.db.get(row.connectedBy);
      return { row, base: { problem: row.problem ?? null, connectedAt: row.connectedAt, connectedBy: by?.name ?? "Former member" } };
    };
    const slack = await about("slack");
    const email = await about("email");
    return {
      canConnectSlack: slackApp() !== null,
      slack: slack && { ...slack.base, teamName: slack.row.account },
      email: email && {
        ...email.base,
        fromName: email.row.fromName ?? "",
        fromEmail: email.row.account,
        replyTo: email.row.replyTo ?? null,
        keyMask: email.row.mask ?? "",
        isVerified: email.row.isVerified ?? null,
      },
    };
  },
});

// ─── Slack ───────────────────────────────────────────────────────────────────

type Result = { ok: true } | { ok: false; error: string };

const hash = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/** The Slack page that asks the admin to install the app. The state ties its answer to this admin and org. */
export const startSlack = action({
  args: {},
  handler: async (ctx): Promise<{ url: string }> => {
    await ctx.runQuery(internal.lib.auth.requireAdminForAction, {});
    const app = slackApp();
    if (!app) throw new ConvexError("Slack is not set up on this server.");
    const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await ctx.runMutation(internal.connections.saveState, { stateHash: await hash(state) });
    const params = new URLSearchParams({ client_id: app.clientId, scope: SLACK_SCOPES.join(","), redirect_uri: app.redirectUri, state });
    return { url: `https://slack.com/oauth/v2/authorize?${params}` };
  },
});

export const finishSlack = action({
  args: { code: v.string(), state: v.string() },
  handler: async (ctx, { code, state }): Promise<Result> => {
    const app = slackApp();
    const isOurs = await ctx.runMutation(internal.connections.takeState, { stateHash: await hash(state) });
    if (!app || !isOurs) return { ok: false, error: "This link has expired. Connect Slack again." };
    const installed = await finishSlackInstall(app, code);
    if (!installed.ok) return { ok: false, error: installed.reason };
    return await store(ctx, installed.token, { kind: "slack", account: installed.teamName, teamId: installed.teamId });
  },
});

export const saveState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { stateHash }) => {
    const auth = await requireAdmin(ctx);
    const before = await ctx.db
      .query("connectionStates")
      .withIndex("by_userId", (q) => q.eq("userId", auth.userId))
      .take(10);
    for (const row of before) await ctx.db.delete(row._id);
    await ctx.db.insert("connectionStates", { orgId: auth.orgId, userId: auth.userId, stateHash, expiresAt: Date.now() + STATE_TTL_MS });
    return null;
  },
});

/** Works once, for the admin who started, in the org where they did. */
export const takeState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { stateHash }) => {
    const auth = await requireAdmin(ctx);
    const row = await ctx.db
      .query("connectionStates")
      .withIndex("by_stateHash", (q) => q.eq("stateHash", stateHash))
      .unique();
    if (!row || row.userId !== auth.userId || row.orgId !== auth.orgId) return false;
    await ctx.db.delete(row._id);
    return row.expiresAt > Date.now();
  },
});

export type SlackChannels = { ok: true; channels: SlackChannel[] } | { ok: false; error: string };

/** The channels straight from Slack. `onBroken` hears that the connection does not work any more. */
export async function readSlackChannels(connection: { ciphertext: string } | null, onBroken: (problem: string) => Promise<unknown>): Promise<SlackChannels> {
  if (!connection) return { ok: false, error: "Slack is not connected." };
  const token = await readSecret(connection.ciphertext);
  const answer = token ? await slackChannels(token) : UNREADABLE;
  if (answer.ok) return answer;
  if (answer.isDisconnected) await onBroken(answer.reason);
  return { ok: false, error: answer.reason };
}

/** For the channel picker. */
export const listSlackChannels = action({
  args: {},
  handler: async (ctx): Promise<SlackChannels> => {
    const row = await ctx.runQuery(internal.connections.ownConnection, { kind: "slack" });
    return await readSlackChannels(row, (problem) => ctx.runMutation(internal.connections.reportProblem, { kind: "slack", connectedAt: row!.connectedAt, problem }));
  },
});

// ─── Email ───────────────────────────────────────────────────────────────────

async function storedKey(ctx: ActionCtx): Promise<string | null> {
  const row = await ctx.runQuery(internal.connections.ownConnection, { kind: "email" });
  return row && (await readSecret(row.ciphertext));
}

/** Without `key` the stored one stays, if it can still be read. */
export const saveEmail = action({
  args: { key: v.optional(v.string()), fromName: v.string(), fromEmail: v.string(), replyTo: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Result> => {
    const fromName = args.fromName.trim();
    const fromEmail = args.fromEmail.trim().toLowerCase();
    const replyTo = args.replyTo?.trim() || undefined;
    if (!fromName || /["<>\\\r\n]/.test(fromName)) return { ok: false, error: "Write the name the emails come from, without quotes, backslashes or < >." };
    validateStringLength(fromName, NAME_MAX, "The name");
    if (!isEmailAddress(fromEmail)) return { ok: false, error: "The sender is not an email address." };
    if (replyTo && !isEmailAddress(replyTo)) return { ok: false, error: "The reply address is not an email address." };
    const secret = args.key?.trim() || (await storedKey(ctx));
    if (!secret) return { ok: false, error: "Paste a Resend API key." };
    const check = await checkResend(secret, fromEmail.split("@")[1]);
    if (!check.ok) return { ok: false, error: check.reason };
    return await store(ctx, secret, { kind: "email", account: fromEmail, fromName, replyTo, isVerified: check.isVerified ?? undefined });
  },
});

// ─── Both ────────────────────────────────────────────────────────────────────

const accountValidator = {
  kind: connectionKindValidator,
  account: v.string(),
  teamId: v.optional(v.string()),
  fromName: v.optional(v.string()),
  replyTo: v.optional(v.string()),
  isVerified: v.optional(v.boolean()),
};

async function store(ctx: ActionCtx, secret: string, account: { kind: ConnectionKind; account: string; teamId?: string; fromName?: string; replyTo?: string; isVerified?: boolean }): Promise<Result> {
  try {
    const ciphertext = await encryptSecret(secret);
    const unused = await ctx.runMutation(internal.connections.save, { ...account, ciphertext, ...(account.kind === "email" ? { mask: buildKeyMask(secret) } : {}) });
    if (unused) await revoke(unused);
    return { ok: true };
  } catch (error) {
    if (error instanceof SecretCryptoUnavailableError) return { ok: false, error: "Encryption is not set up on this server (AI_KEY_ENCRYPTION_KEK)." };
    throw error;
  }
}

/** The Slack token of a connection that is gone, unless another org uses that workspace too: Slack gave both the same one. */
async function unusedToken(ctx: MutationCtx, gone: Doc<"connections"> | null): Promise<string | null> {
  if (!gone?.teamId) return null;
  const other = await ctx.db
    .query("connections")
    .withIndex("by_teamId", (q) => q.eq("teamId", gone.teamId))
    .first();
  return other ? null : gone.ciphertext;
}

/** Best effort: one that cannot be read any more is forgotten all the same. */
async function revoke(ciphertext: string): Promise<void> {
  const token = await readSecret(ciphertext);
  if (token) await revokeSlack(token);
}

/** Answers with the encrypted token nobody uses any more, to revoke. */
export const save = internalMutation({
  args: { ...accountValidator, ciphertext: v.string(), mask: v.optional(v.string()) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, account) => {
    const auth = await requireAdmin(ctx);
    const row = { orgId: auth.orgId, ...account, connectedBy: auth.userId, connectedAt: Date.now() };
    const existing = await connectionOf(ctx, auth.orgId, account.kind);
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("connections", row);
    return await unusedToken(ctx, existing);
  },
});

export const ownConnection = internalQuery({
  args: { kind: connectionKindValidator },
  handler: async (ctx, { kind }): Promise<(Pick<Doc<"connections">, "ciphertext" | "connectedAt" | "account" | "fromName" | "replyTo"> & { me: { name: string; email: string | null } }) | null> => {
    const auth = await requireAdmin(ctx);
    const row = await connectionOf(ctx, auth.orgId, kind);
    return row && { ciphertext: row.ciphertext, connectedAt: row.connectedAt, account: row.account, fromName: row.fromName, replyTo: row.replyTo, me: { name: auth.user.name, email: auth.user.email ?? null } };
  },
});

export const reportProblem = internalMutation({
  args: { kind: connectionKindValidator, connectedAt: v.number(), problem: v.string() },
  returns: v.null(),
  handler: async (ctx, { kind, connectedAt, problem }) => {
    await markBroken(ctx, (await requireAdmin(ctx)).orgId, kind, connectedAt, problem);
    return null;
  },
});

/** A message to the admin who asks for it, to nobody else. */
export const sendTest = action({
  args: { kind: connectionKindValidator },
  handler: async (ctx, { kind }): Promise<Result> => {
    const row = await ctx.runQuery(internal.connections.ownConnection, { kind });
    if (!row) return { ok: false, error: "It is not connected." };
    if (!row.me.email) return { ok: false, error: "Your account has no email address." };
    const secret = await readSecret(row.ciphertext);
    const text = "This is a test from Agency Flow. Messages from your workflows arrive like this.";
    const outcome: Outcome = !secret
      ? UNREADABLE
      : kind === "slack"
        ? await sendSlack(secret, { kind: "member", name: row.me.name, email: row.me.email }, text)
        : await sendEmail(secret, { from: senderOf(row.fromName ?? "", row.account), replyTo: row.replyTo, to: row.me.email, subject: "Test from Agency Flow", text }, crypto.randomUUID());
    if (outcome.ok) return outcome;
    if (outcome.isDisconnected) await ctx.runMutation(internal.connections.reportProblem, { kind, connectedAt: row.connectedAt, problem: outcome.reason });
    // A second test does no harm, unlike a second email to a client.
    return { ok: false, error: outcome.mayHaveArrived ? "Could not reach Resend. Try again." : outcome.reason };
  },
});

export const disconnect = action({
  args: { kind: connectionKindValidator },
  handler: async (ctx, { kind }): Promise<null> => {
    const unused = await ctx.runMutation(internal.connections.forget, { kind });
    if (unused) await revoke(unused);
    return null;
  },
});

export const forget = internalMutation({
  args: { kind: connectionKindValidator },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { kind }) => {
    const auth = await requireAdmin(ctx);
    const row = await connectionOf(ctx, auth.orgId, kind);
    if (!row) return null;
    await ctx.db.delete(row._id);
    return await unusedToken(ctx, row);
  },
});
