import { formatHoursShort, pluralize } from "../format";

const DAY_MS = 24 * 60 * 60_000;

/** How long what somebody deleted waits in Trash before it is gone for good. */
export const TRASH_DAYS = 30;
export const TRASH_MS = TRASH_DAYS * DAY_MS;

/** The days somebody still has to bring it back, the one that is running included. */
export function daysLeft(deletedAt: number, now: number): number {
  return Math.max(1, Math.ceil((deletedAt + TRASH_MS - now) / DAY_MS));
}

/** Pages that went along are counted up to here. */
export const INSIDE_MAX = 50;
export const insideText = (inside: number) => (inside >= INSIDE_MAX ? `${INSIDE_MAX}+` : String(inside));

/** What a task takes along: "3 sub-tasks", "1h 15m of logged time". */
export const taskContents = ({ subtasks, minutes }: { subtasks: number; minutes: number }): string[] => [
  ...(subtasks > 0 ? [`${subtasks} ${pluralize(subtasks, "sub-task", "sub-tasks")}`] : []),
  ...(minutes > 0 ? [`${formatHoursShort(minutes)} of logged time`] : []),
];
