import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import type { DayLoad } from "@/convex/lib/planHours";
import { formatDuration } from "@/lib/duration";
import { plannerLink, taskLink } from "./links";
import { oneLine } from "./markdown-text";
import type { ChangesData, RenderContext } from "./render";

/**
 * Markdown for the plan (docs/prd-planner-v3.md §6): `fetch("plan")`, the
 * hours at the end of a write, and the plan's lines in the changes feed.
 * Convex computes every number (planHours.ts); hours per day are fractions of
 * a minute and are rounded here, where they are shown.
 */

export type PlanData = FunctionReturnType<typeof api.mcp.fetch.plan>;
export type PlanHoursData = NonNullable<FunctionReturnType<typeof api.mcp.write.savePlan>["hours"]>;
type Person = PlanData["people"][number];
type PlanTask = PlanData["tasks"]["rows"][number];
type TimeOffKind = PlanData["timeOff"][number]["kind"];

const TITLE_MAX = 80;
/** Tasks named of the ones on a person's Today that have no bar for today. */
const TODAY_SHOWN = 10;

const hours = (minutes: number): string => (Math.round(minutes) > 0 ? formatDuration(Math.round(minutes)) : "0h");
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
const dot = (...values: Array<string | null | undefined | false>): string => values.filter(Boolean).join(" · ");

function title(value: string): string {
  const line = oneLine(value);
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line;
}

/** `2026-11-02` or `2026-11-02 – 2026-11-06`. */
export function dateSpan({ startDate, endDate }: { startDate: string; endDate: string }): string {
  return startDate === endDate ? startDate : `${startDate} – ${endDate}`;
}

/** `Mon 11-02`: a day in a list whose year is known. */
function shortDay(date: string): string {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  return `${weekday} ${date.slice(5)}`;
}

/** A bar's amount: `12h (4h × 3 days)`, `4h`, `no hours yet`. */
export function barAmount(minutes: number | null, workingDays?: number): string {
  if (minutes === null) return "no hours yet";
  return workingDays && workingDays > 1
    ? `${hours(minutes)} (${hours(minutes / workingDays)} × ${workingDays} days)`
    : hours(minutes);
}

/** `vacation`, `holiday "Christmas"`, or `off` when the caller may not know more. */
export function timeOffKind({ kind, name }: { kind: TimeOffKind; name: string | null }): string {
  return name ? `${kind} "${oneLine(name)}"` : kind;
}

/** On an entry's own line: "off" alone reads as "not sick", and nobody but an admin can know that. */
export function statedKind(entry: { kind: TimeOffKind; name: string | null }): string {
  return entry.kind === "off" ? "off (reason private, only admins see it)" : timeOffKind(entry);
}

// ─── Days ───────────────────────────────────────────────────────────────────

/** One day in words; `why` is the reason of a day off. */
function dayText(day: DayLoad, why?: string): string {
  const planned = Math.round(day.minutes);
  if (day.dayOff) {
    const reason = why && why !== "off" ? `off (${why})` : "off";
    return planned > 0 ? `${reason}, but ${hours(planned)} planned${day.over ? ", over 8h" : ""}` : reason;
  }
  if (day.over) return `${hours(planned)}, over 8h`;
  if (planned === 0) return "free";
  return Math.round(day.free) > 0 ? `${hours(planned)}, ${hours(day.free)} free` : `${hours(planned)}, full`;
}

/** Days in a row that read the same become one: `Mon 11-02 – Wed 11-04: 4h, 4h free; Thu 11-05: free`. */
function dayRuns(days: readonly DayLoad[], why: (day: DayLoad) => string | undefined): string {
  const runs: { from: string; to: string; text: string }[] = [];
  for (const day of days) {
    const text = dayText(day, why(day));
    const last = runs[runs.length - 1];
    if (last?.text === text) last.to = day.date;
    else runs.push({ from: day.date, to: day.date, text });
  }
  return runs.map(({ from, to, text }) => `${shortDay(from)}${from === to ? "" : ` – ${shortDay(to)}`}: ${text}`).join("; ");
}

/** The end of a write that touched the plan: the days as they are now. */
export function hoursAfter(data: PlanHoursData | undefined): string[] {
  if (!data) return [];
  if (data.people.length === 0) return ["Hours: nobody has work planned on these days."];
  return [
    "Hours per day now (all of the person's work; a full day is 8h):",
    ...data.people.map((person) => {
      const more = person.more
        ? `; and ${count(person.more.days, "more day")}${person.more.over > 0 ? `, ${person.more.over} over 8h` : ""}`
        : "";
      return `- ${oneLine(person.name)}: ${dayRuns(person.days, () => undefined)}${more}`;
    }),
    ...(data.morePeople ? [`- and ${count(data.morePeople, "more person").replace("persons", "people")}`] : []),
    ...(data.morePeople || data.people.some((person) => person.more) ? ['fetch("plan") shows every person and day.'] : []),
  ];
}

// ─── fetch("plan") ──────────────────────────────────────────────────────────

function personLines(person: Person, year: number, barsShown: number): string[] {
  const reasons = new Map(person.off.map((day) => [day.date, timeOffKind(day)]));
  // A weekend is off and says so only when there is work on it.
  const isWeekend = (day: DayLoad) => day.dayOff && !reasons.has(day.date);
  const days = person.days.filter((day) => day.minutes > 0 || !isWeekend(day));
  const bars = person.bars.slice(0, barsShown);
  const hidden = person.bars.length - bars.length + person.moreBars;
  return [
    `- ${dot(
      `${oneLine(person.name)}${person.mine ? " (you)" : ""}`,
      person.email ?? `ref ${person.id}`,
      `${hours(person.minutes)} planned, ${hours(person.free)} free`,
      person.matching && person.matching.of > 0 && `${hours(person.matching.minutes)} of it matches your filter (${person.matching.bars} of ${count(person.matching.of, "bar")})`,
      person.vacationDays > 0 && `${count(person.vacationDays, "vacation day")} in ${year}`,
    )}`,
    ...(days.length > 0 ? [`  ${dayRuns(days, (day) => reasons.get(day.date) ?? (day.dayOff ? "weekend" : undefined))}`] : []),
    ...bars.map(
      (bar) =>
        `  - ${dot(
          `bar ${bar.id}`,
          bar.task ? `${bar.task.identifier} · ${title(bar.task.title)}` : "a task you cannot open",
          bar.task?.client && oneLine(bar.task.client),
          dateSpan(bar),
          barAmount(bar.minutes, bar.workingDays),
          bar.task?.done && "done",
          bar.task?.pastDue && `runs past its due date ${bar.task.pastDue}`,
        )}`,
    ),
    ...(person.today.length > 0
      ? [
          `  - on Today without a bar for today: ${person.today
            .slice(0, TODAY_SHOWN)
            .map((task) => (task ? `${task.identifier} · ${title(task.title)}` : "a task you cannot open"))
            .join("; ")}${person.today.length > TODAY_SHOWN ? `; and ${person.today.length - TODAY_SHOWN} more` : ""}`,
        ]
      : []),
    ...(hidden > 0
      ? [`  (${count(hidden, "more bar")}; narrow with plan.members ["${person.email ?? person.id}"] or fewer days. The hours above count them.)`]
      : []),
  ];
}

function taskLine(task: PlanTask, timezone: string): string {
  const { estimateMinutes: estimate, plannedMinutes: planned, minutesLeft: left } = task;
  const amount =
    estimate === null || left === null
      ? `no estimate${planned > 0 ? `, ${hours(planned)} planned` : ""}`
      : planned > 0
        ? `${hours(left)} left of ${hours(estimate)} (${hours(planned)} planned)`
        : `${hours(left)} left`;
  return `- ${dot(
    task.identifier,
    title(task.title),
    amount,
    task.dueDate && `due ${task.dueDate}${task.overdue ? " (overdue)" : ""}`,
    `created ${new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(task.createdAt))}`,
    task.client ? oneLine(task.client) : "no client",
    task.category && oneLine(task.category),
    task.status && oneLine(task.status),
    task.assignees.length > 0 ? task.assignees.map(oneLine).join(", ") : "unassigned",
  )}`;
}

const ORDER_TEXT: Record<PlanData["order"], string> = { newest: "newest first", oldest: "oldest first", client: "by client" };

function planText(data: PlanData, ctx: RenderContext, shown: { people: number; bars: number; tasks: number }): string {
  const people = data.people.slice(0, shown.people);
  const tasks = data.tasks.rows.slice(0, shown.tasks);
  const hiddenTasks = data.tasks.total - tasks.length;
  return [
    [
      `## Plan ${shortDay(data.from).slice(0, 3)} ${data.from} – ${shortDay(data.to).slice(0, 3)} ${data.to} · today ${data.today} (${data.timezone})`,
      "A full day is 8h. A bar's hours are spread evenly over the person's working days; weekends are listed only with work on them.",
      ...(data.narrowed ? ["Your filter narrows the bars and the tasks. Hours per day and free time count all of a person's work."] : []),
    ].join("\n"),
    `### People (${data.people.length})\n${
      people.flatMap((person) => personLines(person, data.year, shown.bars)).join("\n") || "none"
    }${data.people.length > people.length ? `\n(${count(data.people.length - people.length, "more person").replace("persons", "people")}; narrow with plan.members or fewer days.)` : ""}`,
    `### Time off (${data.timeOff.length})\n${
      data.timeOff
        .map((entry) =>
          `- ${dot(`time off ${entry.id}`, entry.member ? oneLine(entry.member) : "everyone", statedKind(entry), dateSpan(entry), count(entry.workingDays, "working day"))}`,
        )
        .join("\n") || "none"
    }`,
    `### ${data.list === "to_plan" ? "Tasks still to plan" : "Open tasks"} (${data.tasks.total}, overdue and due within 7 days on top, then ${ORDER_TEXT[data.order]})\n${
      tasks.map((task) => taskLine(task, data.timezone)).join("\n") || "none"
    }${hiddenTasks > 0 ? `\n(${count(hiddenTasks, "more task")}; narrow with plan.clients, plan.categories or plan.search.)` : ""}${
      data.tasks.incomplete ? "\n(You have more open tasks than one call reads, so some are missing here; find them with search.)" : ""
    }`,
    `Task links: ${taskLink(ctx.appOrigin, "<key>").replace("%3Ckey%3E", "<key>")} · Planner: ${plannerLink(ctx.appOrigin, data.from)}`,
  ].join("\n\n");
}

/** The plan within the space left: first fewer tasks and bars per person, then fewer people; each cut says so. */
export function renderPlan(data: PlanData, ctx: RenderContext): string {
  const shown = {
    people: data.people.length,
    bars: Math.max(0, ...data.people.map((person) => person.bars.length)),
    tasks: data.tasks.rows.length,
  };
  let text = planText(data, ctx, shown);
  while (ctx.budget !== undefined && text.length > ctx.budget && (shown.people > 1 || shown.bars > 0 || shown.tasks > 5)) {
    if (shown.bars > 0 || shown.tasks > 5) {
      shown.bars = Math.floor(shown.bars * 0.7);
      shown.tasks = Math.max(Math.min(5, shown.tasks), Math.floor(shown.tasks * 0.7));
    } else {
      shown.people = Math.max(1, Math.floor(shown.people * 0.7));
    }
    text = planText(data, ctx, shown);
  }
  return text;
}

// ─── Changes feed ───────────────────────────────────────────────────────────

type PlanChange = Extract<ChangesData["changes"][number], { bar: unknown } | { timeOff: unknown } | { todayOf: unknown }>;

/** What it says of one state; the same places before and after, so a change shows only what differs as `a → b`. */
function difference(before: readonly string[] | null, after: readonly string[] | null): string {
  if (!before || !after) return dot(...(after ?? before ?? []));
  return dot(...after.map((value, i) => (value === before[i] ? value : `${before[i] || "none"} → ${value || "none"}`)));
}

const PLAN_CHANGE: Record<PlanChange["type"], string> = {
  plan_added: "planned",
  plan_changed: "plan changed",
  plan_removed: "taken off the plan",
  today_added: "put on Today",
  today_removed: "taken off Today",
  time_off_added: "time off added",
  time_off_changed: "time off changed",
  time_off_removed: "time off removed",
};

/** `plan changed · Alice → Bob · 2026-11-02 – 2026-11-04 · 6h · bar k97…`. */
export function planChangeText(change: PlanChange): string {
  if (change.timeOff) {
    const { timeOff } = change;
    const state = (entry: typeof timeOff.after) =>
      entry && [entry.member ? oneLine(entry.member) : "everyone", statedKind({ kind: entry.kind, name: null }), entry.name ? `"${oneLine(entry.name)}"` : "", dateSpan(entry)];
    return dot(PLAN_CHANGE[change.type], difference(state(timeOff.before), state(timeOff.after)), `ref ${timeOff.ref}`);
  }
  if (!change.bar) return dot(PLAN_CHANGE[change.type], oneLine(change.todayOf ?? ""));
  const state = (bar: typeof change.bar.after) => bar && [oneLine(bar.member), dateSpan(bar), barAmount(bar.minutes)];
  return dot(PLAN_CHANGE[change.type], difference(state(change.bar.before), state(change.bar.after)), `bar ${change.bar.ref}`);
}
