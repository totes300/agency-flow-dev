/**
 * Slack and Resend over HTTP. Each call answers with what happened in words a
 * person can read, never with the provider's raw answer or a key. No `ctx`, no
 * database: the outbox (messages.ts) decides what a failure means for a run.
 */

import { LINK } from "../../lib/plain-line";
import type { SlackTarget } from "./model";

export type Outcome =
  | { ok: true }
  | {
      ok: false;
      reason: string;
      /** Nobody knows whether it was sent. */
      mayHaveArrived?: boolean;
      /** Worth another try by itself. Missing when a second one could send twice, or would fail the same way. */
      retry?: { inMs?: number; isBusy?: boolean };
      /** The connection itself no longer works. */
      isDisconnected?: boolean;
    };

const TIMEOUT_MS = 20_000;
const SECOND = 1000;

type Answer = { status: number; retryAfterMs?: number; body: Record<string, unknown> };

/** Null when no answer came: not sent, or sent and not heard of. */
async function call(url: string, init: RequestInit): Promise<Answer | null> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const seconds = Number(response.headers.get("retry-after"));
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, body, ...(seconds > 0 ? { retryAfterMs: seconds * SECOND } : {}) };
  } catch (error) {
    // Without the address's arguments or anything that was sent.
    const { name, message } = error instanceof Error ? error : { name: "Error", message: String(error) };
    console.warn(`No answer from ${url.split("?")[0]}: ${name}: ${message.split(url).join("the address")}`);
    return null;
  }
}

const json = (token: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8", ...headers },
  body: JSON.stringify(body),
});

// ─── Resend ──────────────────────────────────────────────────────────────────

const RESEND = "https://api.resend.com";

export type Email = { from: string; replyTo?: string; to: string; subject: string; text: string };

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The text as a plain email: its line breaks, and addresses that can be clicked. */
export function emailHtml(text: string): string {
  const linked = text
    .split(LINK)
    // With one group, `split` puts every address at an odd place.
    .map((part, i) => (i % 2 === 1 ? `<a href="${escapeHtml(part)}">${escapeHtml(part)}</a>` : escapeHtml(part)))
    .join("");
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5">${linked.replace(/\r?\n/g, "<br>")}</div>`;
}

/** The stored key or token is there, but this server cannot read it. */
export const UNREADABLE = { ok: false, reason: "The saved key cannot be read.", isDisconnected: true } as const satisfies Outcome;

/** `Name <address>`, with a name that may hold a comma. */
export const senderOf = (name: string, address: string): string => `"${name}" <${address}>`;

const UNCLEAR = "so the email may have arrived. Ask before you try again.";

/** `key` is the same for every try of one message, so Resend sends it once a day at most. */
export async function sendEmail(apiKey: string, { replyTo, ...email }: Email, key: string): Promise<Outcome> {
  const body = { ...email, html: emailHtml(email.text), ...(replyTo ? { reply_to: replyTo } : {}) };
  const answer = await call(`${RESEND}/emails`, json(apiKey, body, { "Idempotency-Key": key }));
  if (!answer) return { ok: false, reason: `Resend did not answer, ${UNCLEAR}`, retry: {}, mayHaveArrived: true };
  const { status, body: error, retryAfterMs } = answer;
  if (status >= 200 && status < 300) return { ok: true };
  if (status === 429) {
    if (String(error.name).endsWith("quota_exceeded")) return { ok: false, reason: "Your Resend plan has no emails left for now." };
    return { ok: false, reason: "Resend is too busy.", retry: { inMs: retryAfterMs ?? 2 * SECOND, isBusy: true } };
  }
  if (status === 401 || error.name === "suspended_api_key" || error.name === "restricted_api_key") {
    return { ok: false, reason: "Resend does not accept the key any more.", isDisconnected: true };
  }
  if (error.name === "concurrent_idempotent_requests" || status >= 500) return { ok: false, reason: `Resend had a problem, ${UNCLEAR}`, retry: {}, mayHaveArrived: true };
  if (status === 403) return { ok: false, reason: `Resend does not send from ${addressOf(email.from)} to ${email.to}. Check that the domain is verified there.` };
  return { ok: false, reason: "Resend refused the email. Check the addresses." };
}

/** The address of `Name <name@example.com>`. */
export const addressOf = (from: string): string => /<([^>]+)>$/.exec(from)?.[1] ?? from;

export type ResendCheck = { ok: true; isVerified: boolean | null } | { ok: false; reason: string };

/** Whether the key works and may send from `domain`; `isVerified` is null for a key that may only send. */
export async function checkResend(apiKey: string, domain: string): Promise<ResendCheck> {
  const answer = await call(`${RESEND}/domains`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!answer) return { ok: false, reason: "Resend did not answer. Try again." };
  if (answer.body.name === "restricted_api_key" && answer.status === 401) return { ok: true, isVerified: null };
  if (answer.status !== 200) return { ok: false, reason: answer.status === 401 || answer.status === 400 || answer.status === 403 ? "Resend does not accept this key." : "Resend had a problem. Try again." };
  const domains = Array.isArray(answer.body.data) ? (answer.body.data as { name?: string; status?: string }[]) : [];
  return { ok: true, isVerified: domains.some(({ name, status }) => name === domain && status === "verified") };
}

// ─── Slack ───────────────────────────────────────────────────────────────────

const SLACK = "https://slack.com/api";
const DISCONNECTED = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired"]);

async function slack(token: string, method: string, args: Record<string, string> | object, isWrite = false): Promise<Answer | null> {
  if (isWrite) return await call(`${SLACK}/${method}`, json(token, args));
  return await call(`${SLACK}/${method}?${new URLSearchParams(args as Record<string, string>)}`, { headers: { Authorization: `Bearer ${token}` } });
}

/** Null when Slack did what was asked. `isSafe`: asking again cannot send a message twice. */
function slackFailure(answer: Answer | null, words: Record<string, string>, isSafe: boolean): Extract<Outcome, { ok: false }> | null {
  if (!answer) {
    return isSafe
      ? { ok: false, reason: "Slack did not answer.", retry: {} }
      : { ok: false, reason: "Slack did not answer, so the message may have arrived. Look in Slack before you try again." };
  }
  if (answer.body.ok === true) return null;
  const error = String(answer.body.error ?? "");
  if (answer.status === 429 || error === "ratelimited" || error === "rate_limited") {
    return { ok: false, reason: "Slack is too busy.", retry: { inMs: answer.retryAfterMs ?? 30 * SECOND, isBusy: true } };
  }
  if (DISCONNECTED.has(error)) return { ok: false, reason: "Slack is not connected any more.", isDisconnected: true };
  if (answer.status >= 500) return { ok: false, reason: isSafe ? "Slack had a problem." : "Slack had a problem, so the message may have arrived. Look in Slack before you try again.", ...(isSafe ? { retry: {} } : {}) };
  return { ok: false, reason: words[error] ?? (error === "missing_scope" ? "The Slack app may not do this. Connect Slack again." : `Slack refused it (${error.replace(/[^a-z_]/g, "") || "no reason given"}).`) };
}

/** Slack reads `<!channel>` and the like in a text; nothing written in a task may call a whole channel. */
export const escapeSlack = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const isShared = (channel: SlackChannelRow): boolean => Boolean(channel.is_ext_shared || channel.is_pending_ext_shared);

export async function sendSlack(token: string, to: SlackTarget, text: string): Promise<Outcome> {
  let channel: string;
  if (to.kind === "member") {
    const found = await slack(token, "users.lookupByEmail", { email: to.email });
    const failure = slackFailure(found, { users_not_found: `${to.name} is not in Slack with the address ${to.email}.` }, true);
    if (failure) return failure;
    channel = (found!.body.user as { id: string }).id;
  } else {
    const gone = `The app cannot find #${to.name} in Slack. If it is private, invite the app to it.`;
    const found = await slack(token, "conversations.info", { channel: to.id });
    const failure = slackFailure(found, { channel_not_found: gone }, true);
    if (failure) return failure;
    const row = found!.body.channel as SlackChannelRow;
    if (row.is_archived) return { ok: false, reason: `#${to.name} is archived in Slack, so nobody would see it.` };
    if (isShared(row) && !to.isShared) return { ok: false, reason: `#${to.name} is now shared with another company. Choose it again in the step if they may read this.` };
    channel = to.id;
  }
  const where = to.kind === "member" ? to.name : `#${to.name}`;
  const answer = await slack(token, "chat.postMessage", { channel, text: escapeSlack(text), unfurl_links: false, unfurl_media: false }, true);
  const failure = slackFailure(
    answer,
    {
      not_in_channel: `The app is not in ${where}. Invite it there in Slack.`,
      channel_not_found: `The app is not in ${where}. Invite it there in Slack.`,
      is_archived: `${where} is archived in Slack, so nobody would see it.`,
      restricted_action: `Your Slack workspace does not let apps write in ${where}.`,
    },
    false,
  );
  return failure ?? { ok: true };
}

type SlackChannelRow = { id: string; name: string; is_private?: boolean; is_archived?: boolean; is_ext_shared?: boolean; is_pending_ext_shared?: boolean };
export type SlackChannel = { id: string; name: string; isPrivate: boolean; isShared: boolean };

const CHANNEL_PAGES_MAX = 10;

/** The channels the app sees: public ones, and private ones it was invited to. */
export async function slackChannels(token: string): Promise<{ ok: true; channels: SlackChannel[] } | Extract<Outcome, { ok: false }>> {
  const channels: SlackChannel[] = [];
  let cursor = "";
  for (let page = 0; page < CHANNEL_PAGES_MAX; page++) {
    const answer = await slack(token, "conversations.list", { types: "public_channel,private_channel", exclude_archived: "true", limit: "200", ...(cursor ? { cursor } : {}) });
    const failure = slackFailure(answer, {}, true);
    if (failure) return failure;
    for (const row of answer!.body.channels as SlackChannelRow[]) channels.push({ id: row.id, name: row.name, isPrivate: row.is_private === true, isShared: isShared(row) });
    cursor = (answer!.body.response_metadata as { next_cursor?: string } | undefined)?.next_cursor ?? "";
    if (!cursor) break;
  }
  return { ok: true, channels: channels.sort((a, b) => a.name.localeCompare(b.name)) };
}

export const SLACK_SCOPES = ["chat:write", "chat:write.public", "channels:read", "groups:read", "users:read", "users:read.email"] as const;

/** Trades the code Slack sent the admin back with for the app's own token. */
export async function finishSlackInstall(app: { clientId: string; clientSecret: string; redirectUri: string }, code: string): Promise<{ ok: true; token: string; teamName: string; teamId: string } | { ok: false; reason: string }> {
  const answer = await call(`${SLACK}/oauth.v2.access`, {
    method: "POST",
    body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri, code }),
  });
  const { ok, access_token: token, team, is_enterprise_install: isEnterprise } = answer?.body ?? {};
  if (ok !== true || typeof token !== "string") return { ok: false, reason: "Slack did not finish the connection. Try again." };
  if (isEnterprise || !team) return { ok: false, reason: "Install the app in one Slack workspace, not in the whole organization." };
  const { id, name } = team as { id: string; name: string };
  return { ok: true, token, teamId: id, teamName: name };
}

/** Best effort: the connection is forgotten here either way. */
export const revokeSlack = async (token: string): Promise<void> => void (await slack(token, "auth.revoke", {}));
