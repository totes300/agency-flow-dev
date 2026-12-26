import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "./auth";
import type { TimeOffKind } from "./validators";

/**
 * Sick is private (docs/prd-planner-v3.md §4): an admin and the person
 * themselves get the kind, everybody else "off". "Other" reads "off" too: if
 * only sick were hidden, "off" would mean sick.
 *
 * Everything that shows a time off (queries, MCP reads and write results, the
 * changes feed, messages) takes the kind from `visibleKind`, never from the row.
 */

type Viewer = Pick<AuthContext, "isAdmin" | "userId" | "agent">;

export type VisibleTimeOffKind = TimeOffKind | "off";

/** Takes a `timeOff` row or a time off snapshot of `planLog`. */
export function visibleKind(
  auth: Viewer,
  entry: { userId?: Id<"users"> | null; kind: TimeOffKind },
): VisibleTimeOffKind {
  if (entry.kind !== "sick" && entry.kind !== "other") return entry.kind;
  return auth.isAdmin || entry.userId === personIdOf(auth) ? entry.kind : "off";
}

export type VisibleTimeOff = {
  _id: Id<"timeOff">;
  /** Null = everyone, a public holiday. */
  userId: Id<"users"> | null;
  kind: VisibleTimeOffKind;
  name: string | null;
  startDate: string;
  endDate: string;
  mine: boolean;
  canEdit: boolean;
};

export function visibleTimeOff(auth: Viewer, entry: Doc<"timeOff">): VisibleTimeOff {
  const mine = entry.userId === personIdOf(auth);
  return {
    _id: entry._id,
    userId: entry.userId ?? null,
    kind: visibleKind(auth, entry),
    name: entry.name ?? null,
    startDate: entry.startDate,
    endDate: entry.endDate,
    mine,
    canEdit: auth.isAdmin || mine,
  };
}
