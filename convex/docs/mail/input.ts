import { ConvexError } from "convex/values";
import { checkMailSizes, type MailInput } from "./store";
import { MAIL_ID_MAX, MCP_BATCH_MAX } from "../../../lib/mcp/limits";
import { cutText, plainLine } from "../../../lib/plain-line";

/**
 * What agents send to save emails, read and checked without the database
 * (docs/plan-client-emails-build.md §4). Every refusal says what to send
 * instead: it is all the agent has to go on.
 */

export type SaveEmailsInput = {
  /** The thread's id in the mailbox (gmail:<id>), the ref an earlier answer gave, or "new". */
  thread?: string;
  subject?: string;
  project?: string;
  client?: string;
  emails?: { id?: string; from: string; to?: string; at: string; text: string }[];
  tasks?: EmailTaskInput[];
};

export type EmailTaskInput = {
  ref?: string;
  title?: string;
  assignees?: string[];
  /** The email's id in the mailbox, or "#2": the second of this call. */
  email: string;
  quote?: string;
  effect: "work" | "note";
  status?: string;
  /** Of a new task: every task the email has already, so nobody makes one without knowing of them. */
  besides?: string[];
};

/** An email named by its place in this call (from 0), or by its id. */
export type NamedEmail = { index: number } | { id: string };
export type EmailTask = Omit<EmailTaskInput, "email" | "ref" | "title"> & { email: NamedEmail } & ({ ref: string; title?: undefined } | { ref?: undefined; title: string });
export type EmailsCall = Pick<SaveEmailsInput, "project" | "client"> & { thread?: string; subject?: string; emails: MailInput[]; tasks: EmailTask[] };

const AT_EXAMPLE = '"2026-12-30T09:12:00Z"';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** What `Date.parse` may be asked: it also reads "email 1" as a day in 2001. ISO, or the Date line of an email. */
const DATE_TIME = /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|(?:[A-Za-z]{3}, )?\d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2})/;

/** What was sent, short enough to repeat in a refusal. */
const shown = (raw: string) => `"${cutText(plainLine(raw), 60)}"`;

/** `field`: what the refusal calls it. A bare date is that day at noon, so it stays the same day in most time zones. */
export function readTime(raw: string, field: string): { at: number; dateOnly: boolean } {
  const value = raw.trim();
  const dateOnly = DATE.test(value);
  const at = dateOnly ? Date.parse(`${value}T12:00:00Z`) : DATE_TIME.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) throw new ConvexError(`${field}: ${shown(raw)} is not a date and time. Write it like ${AT_EXAMPLE}.`);
  return { at, dateOnly };
}

function readEmail({ id, from, to, at, text }: NonNullable<SaveEmailsInput["emails"]>[number], i: number): MailInput {
  const externalId = id?.trim() || undefined;
  // Never cut: two long ids that begin alike would become one email.
  if (externalId && externalId.length > MAIL_ID_MAX) throw new ConvexError(`The id of emails ${i + 1} is ${externalId.length} characters; at most ${MAIL_ID_MAX} are accepted.`);
  return { externalId, from, to, text, ...readTime(at, `emails ${i + 1} at`) };
}

function readNamedEmail(raw: string, label: string, emails: readonly MailInput[]): NamedEmail {
  const id = raw.trim();
  const place = /^#(\d+)$/.exec(id);
  if (!place) {
    if (!id) throw new ConvexError(`${label} needs email: the email's id in the mailbox, or "#1" for the first email of this call.`);
    const index = emails.findIndex((email) => email.externalId === id);
    return index < 0 ? { id } : { index };
  }
  const index = Number(place[1]) - 1;
  if (index >= 0 && index < emails.length) return { index };
  throw new ConvexError(
    emails.length === 0
      ? `${label} names email ${id}, but this call sends no emails. Name a saved email by its id in the mailbox.`
      : `${label} names email ${id}, but this call has ${emails.length === 1 ? "one email, #1" : `${emails.length} emails, #1 to #${emails.length}`}.`,
  );
}

function readTask(input: EmailTaskInput, i: number, emails: readonly MailInput[]): EmailTask {
  const label = `tasks ${i + 1}`;
  const { ref, title, email, ...rest } = input;
  const named = { ...rest, email: readNamedEmail(email, label, emails) };
  const [key, words] = [ref?.trim(), title?.trim()];
  if (Boolean(key) === Boolean(words)) throw new ConvexError(`${label} needs either ref (a task that exists, e.g. "ARLO-21") or title (a new task)${key ? ", not both" : ""}.`);
  if (!key) return { ...named, title: words! };
  if (rest.assignees) throw new ConvexError(`${label}: assignees are for a new task. Leave them out here and change the people of ${shown(key)} with save_tasks.`);
  if (rest.besides) throw new ConvexError(`${label}: besides is for a new task. Leave it out here.`);
  if (rest.status !== undefined && rest.effect === "note") {
    throw new ConvexError(`${label}: a "note" leaves the task as it is. Leave status out, or use effect "work" if the email asks for work.`);
  }
  return { ...named, ref: key };
}

const isSame = (a: NamedEmail, b: NamedEmail) => ("index" in a ? "index" in b && a.index === b.index : "id" in b && a.id === b.id);

export function readEmailsCall(input: SaveEmailsInput): EmailsCall {
  const { project, client } = input;
  const [thread, subject] = [input.thread?.trim() || undefined, plainLine(input.subject ?? "") || undefined];
  const emails = (input.emails ?? []).map(readEmail);
  checkMailSizes(emails);
  const sent = input.tasks ?? [];
  if (emails.length === 0 && sent.length === 0) throw new ConvexError("There is nothing to save: send emails, tasks or both.");
  if (sent.length > MCP_BATCH_MAX) throw new ConvexError(`${sent.length} tasks are too many for one call (at most ${MCP_BATCH_MAX}).`);
  const tasks = sent.map((task, i) => readTask(task, i, emails));
  tasks.forEach((task, i) => {
    const twin = tasks.findIndex((other) => other.title !== undefined && other.title === task.title && isSame(other.email, task.email));
    if (twin >= 0 && twin < i) throw new ConvexError(`tasks ${twin + 1} and ${i + 1} are new tasks with one title from one email. Send it once, or give them different titles.`);
  });
  return { thread, subject, project, client, emails, tasks };
}
