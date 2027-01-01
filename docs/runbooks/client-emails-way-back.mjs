// node docs/runbooks/client-emails-way-back.mjs <backup.zip> <now.zip> <out.zip>
//
// Step 3 of client-emails-way-back.md. A backup also brings back who could open
// what on its day. This writes a copy of it in which nobody can open more than
// they can now: its content is the backup's, access is what held then AND holds now.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Who is in, and what is connected: as it is now, row for row. */
const AS_NOW = ["users", "orgMembers", "mcpConnections", "coworkers", "connections", "webhookEndpoints", "workflowHooks"];

const [backup, now, out] = process.argv.slice(2).map((path) => resolve(path));
if (!backup || !now || !out) throw new Error("Name three files: the backup, the export of now, and the file to write.");
if (!JSON.rawJSON) throw new Error("This needs Node 22 or newer.");
if (existsSync(out)) throw new Error(`${out} is there already. Move it away first.`);

const names = (zip) => execFileSync("unzip", ["-Z1", zip], { maxBuffer: 1e9 }).toString().split("\n");
const has = new Map([backup, now].map((zip) => [zip, new Set(names(zip))]));
const read = (zip, name) => (has.get(zip).has(name) ? execFileSync("unzip", ["-p", zip, name], { maxBuffer: 4e9 }) : Buffer.from(""));
// Convex tells 5.0 (a number) from 5 (a bigint), JavaScript does not: numbers go through as they are written.
const asWritten = (_, value, { source }) => (typeof value === "number" ? JSON.rawJSON(source) : value);
const fileOf = (table) => `${table}/documents.jsonl`;
const rows = (zip, table) => read(zip, fileOf(table)).toString().split("\n").filter(Boolean).map((line) => JSON.parse(line, asWritten));
for (const zip of [backup, now]) if (rows(zip, "orgMembers").length === 0) throw new Error(`${zip} has no members in it: this is not a whole export.`);

const dir = mkdtempSync(join(tmpdir(), "way-back-"));
const changed = [];
const put = (name, content) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), content, { mode: 0o600 });
  changed.push(name);
};
const write = (table, list) => put(fileOf(table), list.map((row) => `${JSON.stringify(row)}\n`).join(""));
const byId = (table) => new Map(rows(now, table).map((row) => [row._id, row]));

for (const table of AS_NOW) for (const name of [fileOf(table), `${table}/generated_schema.jsonl`]) if (has.get(now).has(name)) put(name, read(now, name));

const projects = byId("projects");
let offTeams = 0;
write("projects", rows(backup, "projects").map((project) => {
  if (!project.teamMembers) return project;
  const team = projects.get(project._id)?.teamMembers ?? [];
  const teamMembers = project.teamMembers.filter((id) => team.includes(id));
  offTeams += project.teamMembers.length - teamMembers.length;
  return { ...project, teamMembers };
}));

const pair = ({ taskId, userId }) => `${taskId} ${userId}`;
const assigned = new Set(rows(now, "taskAssignees").map(pair));
const assignees = rows(backup, "taskAssignees");
const stay = assignees.filter((row) => assigned.has(pair(row)));
write("taskAssignees", stay);

// Who is on a task may open its sub-tasks. One that is not under that task any more stands alone.
const tasks = byId("tasks");
const old = rows(backup, "tasks");
const lifted = old.filter((task) => task.parentTaskId && tasks.get(task._id)?.parentTaskId !== task.parentTaskId);
const alone = new Set(lifted.map(({ _id }) => _id));
const left = new Set(lifted.map(({ parentTaskId }) => parentTaskId));
/** The counters of a task that lost one, by the rules of convex/tasks/derived.ts. Written as Convex writes numbers. */
const counters = (id) => {
  const active = old.filter((task) => task.parentTaskId === id && !alone.has(task._id) && !task.archivedAt);
  const done = active.filter(({ statusCategory }) => statusCategory === "completed" || statusCategory === "canceled");
  return { subtaskCount: JSON.rawJSON(`${active.length}.0`), subtaskDoneCount: JSON.rawJSON(`${done.length}.0`) };
};
write("tasks", old.map(({ parentTaskId, ...task }) => ({
  ...task,
  ...(parentTaskId && !alone.has(task._id) ? { parentTaskId } : {}),
  ...(left.has(task._id) ? counters(task._id) : {}),
  assigneeIds: task.assigneeIds.filter((userId) => assigned.has(pair({ taskId: task._id, userId }))),
})));

// A page that was moved, locked or made private since: for admins, until one of them puts it where it belongs.
const pages = byId("docs");
const closed = new Map(rows(backup, "docs").flatMap((doc) => (doc.scope === "admins" || doc.scope.startsWith("private:") || pages.get(doc._id)?.scope === doc.scope ? [] : [[doc._id, doc.title]])));
write("docs", rows(backup, "docs").map((doc) => (closed.has(doc._id) ? { ...doc, scope: "admins", adminsOnly: true } : doc)));
write("docTexts", rows(backup, "docTexts").map((row) => (closed.has(row.docId) ? { ...row, scope: "admins", audience: "admins" } : row)));

// An automation that was switched off or changed since does not start to write to people again.
const flows = byId("workflows");
const off = [];
write("workflows", rows(backup, "workflows").map((flow) => {
  const isOn = flow.enabled && flows.get(flow._id)?.enabled === true && flows.get(flow._id).liveVersionId === flow.liveVersionId;
  if (flow.enabled && !isOn) off.push(flow.name);
  return { ...flow, enabled: isOn };
}));

copyFileSync(backup, out);
execFileSync("zip", ["-q", out, ...changed], { cwd: dir });
rmSync(dir, { recursive: true });

console.log(`Written: ${out}`);
console.log(`People and connections: as they are now. Taken off a project's team: ${offTeams}. Taken off a task: ${assignees.length - stay.length}.`);
console.log(`Sub-tasks that stand alone until somebody puts them back: ${lifted.length}${lifted.map(({ identifier, title }) => `\n- ${identifier} ${title}`).join("")}`);
console.log(`Pages only admins see until somebody unlocks them: ${closed.size}${[...closed.values()].map((title) => `\n- ${title}`).join("")}`);
console.log(`Workflows that stay off: ${off.length}${off.map((name) => `\n- ${name}`).join("")}`);
