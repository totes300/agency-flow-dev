import type { Doc } from "../../_generated/dataModel";
import { MAIL_SOURCE, mailAddress, mailName, mailSubject } from "../../../lib/docs/mail";
import { inQuotes } from "../../../lib/plain-line";

/** How a refusal names a thread. Its subject is written outside: between quotes it cannot close. */
export const nameThread = ({ _id, title }: Doc<"docs">): string => `${inQuotes(mailSubject(title))} (thread ${_id})`;

/** An email without its text. */
export type Head = Doc<"docMessages">;

export type Writer = { name: string; ours: boolean };
export type ThreadCall = { source: string; emails: number; firstAt: number; at: number; writers: Writer[]; snippet: string };

const WRITERS_MAX = 12;

/** The thread's own row (`docs.call`) from its emails, oldest first. The one place that says what a thread shows in a list. */
export function threadCall(heads: readonly Head[]): ThreadCall {
  const writers = new Map<string, Writer>();
  for (const { from, ours } of heads) {
    const name = mailName(from);
    const key = mailAddress(from) ?? name.toLowerCase();
    const known = writers.get(key);
    if (known) known.ours ||= ours;
    else writers.set(key, { name, ours });
  }
  const all = [...writers.values()];
  const newest = heads[heads.length - 1];
  return {
    source: MAIL_SOURCE,
    emails: heads.length,
    firstAt: heads[0].at,
    at: newest.at,
    writers: [...all.filter((writer) => !writer.ours), ...all.filter((writer) => writer.ours)].slice(0, WRITERS_MAX),
    snippet: newest.snippet,
  };
}

/** What a list shows of a thread. */
export function threadRow({ call, createdAt }: Doc<"docs">) {
  const at = call?.at ?? createdAt;
  return {
    count: call?.emails ?? 0,
    firstAt: call?.firstAt ?? at,
    lastAt: at,
    writers: call?.writers ?? [],
    snippet: call?.snippet ?? "",
  };
}
