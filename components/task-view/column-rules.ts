import type { TaskViewSpec } from "@/convex/tasks/model"

/**
 * What a view shows and where (docs/prd-tasks-refactor.md §6.3, U2, U3). Pure:
 * `columns.tsx` adds the cell renderers on top.
 *
 * Two lists, on purpose:
 * - **properties** are what a view stores and the Display menu toggles. The
 *   board's cards read them directly.
 * - **columns** are the list's tracks. Client and category are two properties
 *   in one column ("Kairos · Design"), and the status is always an icon.
 *
 * Every row shares one CSS grid template built from the visible columns, so
 * each value sits on one vertical line.
 */

export type ViewProperty = TaskViewSpec["visibleProperties"][number]
/** `statusIcon` is a leftover of stored views: the list derives the icon from `status`. */
type ShownProperty = Exclude<ViewProperty, "statusIcon">

export type ColumnKey =
  | Exclude<ShownProperty, "client" | "category">
  /** The star: no property of a view, every list has it. */
  | "today"
  /** Client · Category. */
  | "place"

/** The properties a person can turn on and off, in the Display menu's order. */
export const DISPLAY_PROPERTIES: readonly { key: Exclude<ShownProperty, "title">; label: string }[] = [
  { key: "priority", label: "Priority" },
  { key: "id", label: "ID" },
  { key: "status", label: "Status" },
  { key: "client", label: "Client" },
  { key: "category", label: "Category" },
  { key: "labels", label: "Labels" },
  { key: "assignee", label: "Assignee" },
  { key: "due", label: "Due date" },
  { key: "estimate", label: "Estimate" },
  { key: "time", label: "Time" },
  { key: "created", label: "Created" },
  { key: "activity", label: "Last activity" },
]

export type ColumnMeta = {
  key: ColumnKey
  /** Where the track stops growing; the same as `minWidth` = it never grows. */
  maxWidth: number
  minWidth: number
  /** The column's name for screen readers. */
  header: string
}

const fixed = (key: ColumnKey, width: number, header: string): ColumnMeta => ({ key, minWidth: width, maxWidth: width, header })

/**
 * The columns in display order. Each stops growing at a comfortable width, so
 * on a wide screen a row stays short enough to read in one glance and the
 * spare space is left empty at the right.
 */
export const COLUMNS: readonly ColumnMeta[] = [
  fixed("today", 24, "Today"),
  // Room for a seven-letter project code and three digits.
  fixed("id", 94, "ID"),
  fixed("status", 20, "Status"),
  { key: "title", minWidth: 232, maxWidth: 480, header: "Task" },
  { key: "place", minWidth: 112, maxWidth: 180, header: "Client and category" },
  { key: "labels", minWidth: 140, maxWidth: 200, header: "Labels" },
  fixed("due", 82, "Due date"),
  fixed("priority", 20, "Priority"),
  fixed("assignee", 52, "Assignee"),
  fixed("estimate", 64, "Estimate"),
  fixed("time", 76, "Time"),
  fixed("created", 72, "Created"),
  { key: "activity", minWidth: 200, maxWidth: 320, header: "Last activity" },
]

const COLUMN_BY_KEY = new Map(COLUMNS.map((c) => [c.key, c]))

export function columnMeta(key: ColumnKey): ColumnMeta {
  const meta = COLUMN_BY_KEY.get(key)
  if (!meta) throw new Error(`Unknown column "${key}"`)
  return meta
}

/** Gap between tracks, and the row's inset plus padding (`ROW_GRID_CLASS`; the checkbox slot is on the left). */
export const COLUMN_GAP_PX = 12
export const ROW_PADDING_LEFT_PX = 40
export const ROW_PADDING_RIGHT_PX = 16

// ─── What shows ──────────────────────────────────────────────────────────────

/**
 * A view inside one project (the project Tasks tab, §6.1): every row has the
 * same project and client, so the client, project/client grouping and
 * project/client filters would only repeat the context (U3).
 */
export type ViewContext = { projectScoped?: boolean }

export const PROJECT_CONTEXT_HIDDEN_GROUPS: ReadonlySet<TaskViewSpec["groupBy"]> = new Set(["project", "client"])
export const PROJECT_CONTEXT_HIDDEN_PROPERTIES: ReadonlySet<ViewProperty> = new Set(["client"])

/** The property a grouping already shows in its group header, so rows and cards must not repeat it (U3). */
const PROPERTY_SHOWN_BY_GROUP: Partial<Record<TaskViewSpec["groupBy"], ViewProperty>> = {
  status: "status",
  priority: "priority",
  assignee: "assignee",
  project: "client",
  client: "client",
  workCategory: "category",
  label: "labels",
}

type ShownSpec = Pick<TaskViewSpec, "visibleProperties" | "groupBy">

/** The view's own properties, without what the group header or the context already says. */
export function visibleProperties(spec: ShownSpec, context: ViewContext = {}): ReadonlySet<ViewProperty> {
  const hiddenByGroup = PROPERTY_SHOWN_BY_GROUP[spec.groupBy]
  return new Set(
    spec.visibleProperties.filter(
      (p) =>
        p !== "statusIcon" &&
        p !== hiddenByGroup &&
        !(context.projectScoped && PROJECT_CONTEXT_HIDDEN_PROPERTIES.has(p)),
    ),
  )
}

/** What a board card never shows: the ID (U3) and what only a list has room for. */
const LIST_ONLY: ReadonlySet<ViewProperty> = new Set(["id", "created", "activity"])

export function boardProperties(spec: ShownSpec, context: ViewContext = {}): ReadonlySet<ViewProperty> {
  return new Set([...visibleProperties(spec, context)].filter((p) => !LIST_ONLY.has(p)))
}

/**
 * The list's columns, in display order (U2/U3). The star and the title always
 * show. The status keeps its place when the list is grouped by status: it is
 * the button that changes it, only grey until you point at it.
 */
export function listColumns(spec: ShownSpec, context: ViewContext = {}): ColumnKey[] {
  const shown = visibleProperties(spec, context)
  return COLUMNS.map((c) => c.key).filter((key) => {
    if (key === "today" || key === "title") return true
    if (key === "status") return spec.visibleProperties.includes("status")
    if (key === "place") return shown.has("client") || shown.has("category")
    return shown.has(key)
  })
}

// ─── Tracks ──────────────────────────────────────────────────────────────────

const trackOf = ({ minWidth, maxWidth }: ColumnMeta) =>
  minWidth === maxWidth ? `${minWidth}px` : `minmax(${minWidth}px,${maxWidth}px)`

/**
 * One track per column. The title grows first and the client column takes what
 * is left (`100cqw` is the grid's own width, see `TaskGrid`).
 * `fluid`: the title takes the spare width (lists whose group totals sit at the right edge).
 */
export function gridTemplateFor(keys: readonly ColumnKey[], { fluid = false }: { fluid?: boolean } = {}): string {
  const others = keys.reduce((sum, k) => (k === "place" ? sum : sum + (k === "title" ? columnMeta(k).maxWidth : columnMeta(k).minWidth)), 0)
  const taken = others + gapsOf(keys) + ROW_PADDING_LEFT_PX + ROW_PADDING_RIGHT_PX
  return keys
    .map((k) => {
      const meta = columnMeta(k)
      if (fluid) return k === "title" ? `minmax(${meta.minWidth}px,1fr)` : trackOf(meta)
      return k === "place" ? `clamp(${meta.minWidth}px,100cqw - ${taken}px,${meta.maxWidth}px)` : trackOf(meta)
    })
    .join(" ")
}

const gapsOf = (keys: readonly ColumnKey[]) => Math.max(0, keys.length - 1) * COLUMN_GAP_PX

/** Sum of track minimums + gaps + row padding: below this the list turns compact, or scrolls sideways. */
export function tableMinWidthFor(keys: readonly ColumnKey[]): number {
  return keys.reduce((sum, k) => sum + columnMeta(k).minWidth, 0) + gapsOf(keys) + ROW_PADDING_LEFT_PX + ROW_PADDING_RIGHT_PX
}

// ─── The compact list ────────────────────────────────────────────────────────

/** What a narrow list keeps (beside the task panel, on a phone): the columns needed to scan. The open task shows the rest. */
const COMPACT_COLUMNS: ReadonlySet<ColumnKey> = new Set(["today", "status", "title", "due", "priority", "assignee", "time"])
/** From this width of its own the title has room for the client next to it. */
const COMPACT_TITLE_WITH_CLIENT = 300
/** Dropped in this order, each once the title would get less than its `titleMin`: the due date and the time hold out longest. */
const COMPACT_OPTIONAL: readonly { key: ColumnKey; titleMin: number }[] = [
  { key: "priority", titleMin: 220 },
  { key: "assignee", titleMin: 220 },
  { key: "due", titleMin: 180 },
  { key: "time", titleMin: 180 },
]

export function compactTemplateFor(keys: readonly ColumnKey[]): string {
  return keys.map((k) => (k === "title" ? "minmax(0,1fr)" : `${columnMeta(k).minWidth}px`)).join(" ")
}

/** The compact columns that leave a readable title at this list width, and whether the client fits next to it. */
export function fitCompactColumns(keys: readonly ColumnKey[], listWidth: number): { keys: ColumnKey[]; details: boolean } {
  let fitted = keys.filter((k) => COMPACT_COLUMNS.has(k))
  const titleWidth = () => listWidth - (tableMinWidthFor(fitted) - columnMeta("title").minWidth)
  for (const { key, titleMin } of COMPACT_OPTIONAL) {
    if (titleWidth() < titleMin) fitted = fitted.filter((k) => k !== key)
  }
  return { keys: fitted, details: titleWidth() >= COMPACT_TITLE_WITH_CLIENT }
}

/**
 * How a list lays out its tracks: `compact` when it is narrow, `fluid` for a
 * list whose group totals sit at the right edge, otherwise the registry's own
 * tracks.
 */
export type ListLayout = "compact" | "fluid"

export function listTemplate(keys: readonly ColumnKey[], layout: ListLayout | undefined): string | undefined {
  if (layout === "compact") return compactTemplateFor(keys)
  return layout === "fluid" ? gridTemplateFor(keys, { fluid: true }) : undefined
}
