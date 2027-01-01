// node docs/runbooks/client-emails-way-back.mjs <now.zip> <out.zip>
//
// Step 3 of client-emails-way-back.md. Writes a copy of an export in which the
// emails have the shape they had before the release, so that the old code can
// read them. Everything else goes through as it is: nobody's work, and nobody's access.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** How much of a thread the old app shows as one page, and how much of it the old search reads. */
const VIEW_BYTES_MAX = 400_000;
const WORDS_MAX = 230_000;

const [now, out] = process.argv.slice(2).map((path) => resolve(path));
if (!now || !out) throw new Error("Name two files: the export of now, and the file to write.");
if (!JSON.rawJSON) throw new Error("This needs Node 22 or newer.");
if (existsSync(out)) throw new Error(`${out} is there already. Move it away first.`);

// Convex tells 5.0 (a number) from 5 (a bigint), JavaScript does not: numbers go through as they are written.
const asWritten = (_, value, { source }) => (typeof value === "number" ? JSON.rawJSON(source) : value);
const number = (value) => JSON.rawJSON(Number.isInteger(value) ? `${value}.0` : `${value}`);
const valueOf = (raw) => Number(raw.rawJSON);

const without = (row, ...fields) => Object.fromEntries(Object.entries(row).filter(([field]) => !fields.includes(field)));

const has = new Set(execFileSync("unzip", ["-Z1", now], { maxBuffer: 1e9 }).toString().split("\n"));
const fileOf = (table) => `${table}/documents.jsonl`;
const rows = (table) => {
  if (!has.has(fileOf(table))) return [];
  return execFileSync("unzip", ["-p", now, fileOf(table)], { maxBuffer: 4e9 }).toString().split("\n").filter(Boolean).map((line) => JSON.parse(line, asWritten));
};
if (rows("orgMembers").length === 0) throw new Error(`${now} has no members in it: this is not a whole export.`);

const dir = mkdtempSync(join(tmpdir(), "way-back-"));
// It holds all emails as plain text: nothing of it stays, also when this breaks off.
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const changed = [];
const write = (table, list) => {
  if (!has.has(fileOf(table))) return;
  const path = join(dir, fileOf(table));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, list.map((row) => `${JSON.stringify(row)}\n`).join(""), { mode: 0o600 });
  changed.push(fileOf(table));
};

// Each email with its text in its row, as before.
const texts = new Map(rows("docMessageTexts").map((row) => [row.messageId, row.text]));
const emails = rows("docMessages").map((row) => {
  const text = row.text ?? texts.get(row._id);
  if (text === undefined) throw new Error(`The email ${row._id} has no text. Nothing was written.`);
  return { ...without(row, "ours", "snippet", "chars", "hash", "pastTasks"), text };
});
write("docMessages", emails);
for (const table of ["docMessageIds", "docMessageTexts", "docMessageWords"]) write(table, []);

const threads = Map.groupBy(emails, (email) => email.docId);
for (const thread of threads.values()) thread.sort((a, b) => valueOf(a.at) - valueOf(b.at) || valueOf(a._creationTime) - valueOf(b._creationTime));

const docs = rows("docs");
write("docs", docs.map((doc) => {
  const thread = threads.get(doc._id);
  if (!doc.call || !thread) return doc;
  const [first] = thread;
  return { ...doc, call: { ...without(doc.call, "firstAt", "writers", "snippet"), from: first.from, ...(first.to === undefined ? {} : { people: first.to }) } };
}));

// The old app also shows a thread as the text of its page, and searches that.
const zones = new Map(rows("orgSettings").map((row) => [row.orgId, row.timezone]));
const nameOf = (from) => from.replace(/<[^<>]*>\s*$/, "").trim().replace(/^"(.*)"$/, "$1").trim() || from.replace(/[<>]/g, "").trim();
const paragraphs = (text) => text.split(/\n{2,}/).filter((part) => part.trim()).map((part) => ({
  type: "paragraph",
  content: part.split("\n").flatMap((line, i) => [...(i > 0 ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
}));
function pageOf(thread, timeZone = "America/New_York") {
  const day = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
  const parts = [];
  let room = VIEW_BYTES_MAX;
  for (const email of thread.toReversed()) {
    const title = { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: `${nameOf(email.from)} · ${day.format(valueOf(email.at))}` }] };
    const part = [title, ...paragraphs(email.text)];
    room -= Buffer.byteLength(JSON.stringify(part));
    if (room < 0) break;
    parts.push(part);
  }
  const left = thread.length - parts.length;
  if (left > 0) parts.push(paragraphs(`${left} older ${left === 1 ? "email is" : "emails are"} kept, but too long to show here.`));
  return { type: "doc", content: parts.reverse().flatMap((part, i) => (i > 0 ? [{ type: "horizontalRule" }, ...part] : part)) };
}
const bodies = rows("docBodies");
const isShown = new Set(bodies.filter((row) => row.part === "synced").map((row) => row.docId));
const back = docs.filter((doc) => threads.has(doc._id) && !isShown.has(doc._id));
write("docBodies", [...bodies, ...back.map((doc) => ({
  orgId: doc.orgId, docId: doc._id, part: "synced", version: number(1), content: JSON.stringify(pageOf(threads.get(doc._id), zones.get(doc.orgId))),
  editedBy: doc.updatedBy, editedAt: doc.updatedAt, keptAt: doc.updatedAt,
}))]);
write("docTexts", [
  ...rows("docTexts").filter((row) => row.part !== "people"),
  ...back.filter((doc) => doc.archivedAt === undefined).map((doc) => ({
    orgId: doc.orgId, docId: doc._id, part: "synced", scope: doc.scope, audience: doc.scope === "admins" || doc.scope.startsWith("private:") ? doc.scope : "shared",
    text: `${doc.title}\n${threads.get(doc._id).toReversed().map((email) => email.text).join("\n")}`.normalize("NFC").slice(0, WORDS_MAX).toWellFormed(),
  })),
]);

write("docTasks", rows("docTasks").map((row) => without(row, "effect", "made")));
write("notifications", rows("notifications").filter((row) => row.type !== "client_email").map((row) => without(row, "docMessageId")));
// What the old code has no word for: that an email came for a task.
const isNews = (kind) => kind === "email_added";
write("activityLog", rows("activityLog").filter((row) => !isNews(row.type)));
write("tasks", rows("tasks").map((task) => (isNews(task.lastActivity?.kind) ? without(task, "lastActivity") : task)));
write("webhookEndpoints", rows("webhookEndpoints").map((row) => (row.eventTypes ? { ...row, eventTypes: row.eventTypes.filter((type) => !isNews(type)) } : row)));
// The old code repeats a stored answer without asking what its reader may open now.
write("mcpIdempotency", []);

const copy = join(dir, "out.zip");
copyFileSync(now, copy);
execFileSync("zip", ["-q", copy, ...changed], { cwd: dir });
copyFileSync(copy, out);
console.log(`Written: ${out}\n${emails.length} emails in ${threads.size} threads are in the old shape.`);
