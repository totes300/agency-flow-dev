import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { plainLine } from "@/lib/plain-line";
import { docLink, emailLink, taskLink } from "./links";
import { oneLine } from "./markdown-text";
import { fields, notWokenNote, writeHeader, type RenderContext } from "./render";

/**
 * What save_emails answers (docs/plan-client-emails-build.md §4, rule 9): what
 * happened, each thing that went another way than asked, and what to send to
 * change it. The agent may know nothing but this text. No email's words are in
 * it; emails are named as the call counts them, "#1" first.
 */

export type SaveEmailsData = FunctionReturnType<typeof api.mcp.write.saveEmails>;
type SavedEmail = SaveEmailsData["emails"][number];
type SavedTask = SaveEmailsData["tasks"][number];

/** Subjects, titles and ids are written outside: data, between quotes they cannot close. */
const quoted = (text: string): string => JSON.stringify(plainLine(text));
const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;
const nth = (index: number): string => `#${index + 1}`;
const withId = ({ index, id }: SavedEmail): string => (id ? `${nth(index)} (id ${quoted(id)})` : nth(index));

const asksNow = ({ created, effect, status }: SavedTask): boolean => !created && effect === "work" && status.outcome !== "already";
const showsNow = (task: SavedTask): boolean => !task.created && !asksNow(task) && (task.link === "new" || task.link === "moved");

function headline({ emails, tasks }: SaveEmailsData): string {
  const have = (outcome: SavedEmail["outcome"]) => emails.filter((email) => email.outcome === outcome).length;
  const did = [
    [have("new"), "new email", "saved"],
    [have("longer"), "email", "replaced by a longer copy"],
    [tasks.filter((task) => task.created).length, "task", "created"],
    [tasks.filter(asksNow).length, "task", "updated"],
    [tasks.filter(showsNow).length, "task", "linked"],
  ] as const;
  const parts = did.flatMap(([count, noun, verb]) => (count > 0 ? `${counted(count, noun)} ${verb}` : []));
  return parts.length > 0 ? parts.join(", ") : "No new email and no new work";
}

function threadLines({ thread }: SaveEmailsData, ctx: RenderContext): string[] {
  const { docId } = thread;
  return [
    `- Thread ${fields(quoted(thread.subject), thread.created ? "new" : "was here", counted(thread.total, "email"), `in ${thread.place.map(oneLine).join(" › ")}`, `ref ${docId}`, docLink(ctx.appOrigin, docId))}`,
    ...(thread.foundBy ? ["- The thread was found by one of its emails, not by a thread id: the conversation is here already, so it was not started again."] : []),
    ...(thread.elsewhere ? ["- The thread is not where you asked: it was here before, in the place above, and stays there. If that is wrong, tell a person."] : []),
    ...(thread.placeFromTasks ? ["- You gave no project, so the thread went to the project of its tasks."] : []),
    ...(thread.subjectMissing ? [`- The subject is missing. Send the same call again with "thread": "${docId}", "subject" and a new idempotencyKey; nothing is saved twice.`] : []),
  ];
}

const OUTCOME: Record<Exclude<SavedEmail["outcome"], "kept">, string> = { new: "new", same: "here before", longer: "longer copy, now kept instead of the one before" };

function emailLines({ thread, emails }: SaveEmailsData): string[] {
  const groups = Object.entries(OUTCOME).flatMap(([outcome, words]) => {
    const names = emails.filter((email) => email.outcome === outcome).map(({ index, matchedBy }) => (matchedBy === "minute" ? `${nth(index)} (known by sender and time)` : nth(index)));
    return names.length > 0 ? `${words}: ${names.join(", ")}` : [];
  });
  return [
    ...(groups.length > 0 ? [`- Emails ${groups.join(" · ")}`] : []),
    ...emails
      .filter(({ outcome }) => outcome === "kept")
      .map((email) => `- Email ${withId(email)} is here with other words. Those stay, and yours were not saved. Compare them: fetch ${thread.docId}. If yours is another email, send it with its own id and time.`),
  ];
}

function aboutText({ created, link }: SavedTask, email: string): string {
  if (created) return `created from ${email}`;
  switch (link) {
    case "new":
      return `shows ${email} now`;
    case "moved":
      return `is about ${email} now, no longer about an older one`;
    case "known":
      return `was about ${email} before`;
    case "older":
      return `stays about a newer email than ${email}`;
  }
}

function statusText({ created, effect, status }: SavedTask): string {
  const to = oneLine(status.to);
  if (created) return `status ${to}`;
  if (status.outcome === "reopened") return `opened again, status ${oneLine(status.from ?? "")} → ${to}`;
  if (status.outcome === "set") return `status ${oneLine(status.from ?? "")} → ${to}`;
  if (effect === "note") return `only a note, status stays ${to}`;
  if (status.outcome === "kept") return `status stays ${to}: if that means waiting for the client, change it with save_tasks`;
  return `nothing done, since this email or a newer one had asked for work already; status is ${to}, to change it use save_tasks`;
}

/** What to do about words that are not in the email named. A task that stays about a newer email takes no quote at all. */
function quoteText({ thread, emails }: SaveEmailsData, { link, quote }: SavedTask, email: string, ctx: RenderContext): string | null {
  if (!quote || quote.found || link === "older") return null;
  const { said } = quote;
  if (!said) return "the quote is in no email of the thread, so it was left out: send this task again with the client's exact words";
  const index = said.index ?? emails.find(({ messageId }) => messageId === said.messageId)?.index;
  const where = index !== undefined ? nth(index) : said.id ? "another email" : `another email, ${emailLink(ctx.appOrigin, thread.docId, said.messageId)}`;
  const again = said.id ? quoted(said.id) : index !== undefined ? `"${nth(index)}"` : null;
  // A task never goes back to an older email: sending it again would do nothing.
  const next = !said.newer ? `: the task stays with ${email}, the newer one` : again ? `: if the task is about that one, send this task again with "email": ${again}` : "";
  return `the quote is not in ${email} but in ${where}, so it was left out${next}`;
}

function taskLine(data: SaveEmailsData, task: SavedTask, ctx: RenderContext): string {
  const index = data.emails.find(({ messageId }) => messageId === task.messageId)?.index;
  const email = index === undefined ? "the email you named" : nth(index);
  return `- Task ${fields(`[${task.key}](${taskLink(ctx.appOrigin, task.key)})`, quoted(task.title), aboutText(task, email), statusText(task), quoteText(data, task, email, ctx), notWokenNote(task.notWoken))}`;
}

/** The client's emails nobody works on: often right, never silent. */
function noTaskLines({ thread, emails, onNoTask }: SaveEmailsData): string[] {
  const open = emails.filter(({ index }) => onNoTask.includes(index));
  if (open.length === 0) return [];
  // Without its id an email can only be named by its place in a call that sends it.
  const byId = open.every(({ id }) => id);
  const task = `"tasks": [{"ref": "<task>", "email": ${byId ? quoted(open[0].id!) : `"${nth(open[0].index)}"`}, "effect": "work"}]`;
  const how = byId ? `save_emails {"thread": "${thread.docId}", ${task}}` : `send the same call again with ${task} and a new idempotencyKey`;
  return [`- From the client and on no task: ${open.map(withId).join(", ")}. Fine for a thank you. If one asks for something: ${how}; "title" instead of "ref" makes a new task.`];
}

export function renderSaveEmails(data: SaveEmailsData, ctx: RenderContext): string {
  return [writeHeader(headline(data), data.replayed), ...threadLines(data, ctx), ...emailLines(data), ...data.tasks.map((task) => taskLine(data, task, ctx)), ...noTaskLines(data)].join("\n");
}
