import type { TaskViewSpec } from "@/convex/tasks/model"

/**
 * Column registry metadata and the U3 visibility rules
 * (docs/prd-tasks-refactor.md §6.3, U2, U3). Pure: `columns.tsx` adds the
 * cell renderers on top. Every row shares one CSS grid template built from the
 * visible columns, so each property sits on one vertical line.
 */

type ViewProperty = TaskViewSpec["visibleProperties"][number]

/** The view properties, plus the star: no property of its own, it stands before the people on every list. */
export type ColumnKey = ViewProperty | "today"

export type ColumnMeta = {
  key: ColumnKey
  /** CSS grid track. */
  track: string
  /** Minimum width of the track in px (for the table min-width). */
  minWidth: number
  /** The property's name: the Display menu, and the column's name for screen readers. */
  header: string
}

/**
 * Registry in display order. Every column stops growing at a comfortable
 * width, so on a wide screen a row stays short enough to read in one glance
 * and the spare space is left empty at the right.
 */
export const COLUMNS: readonly ColumnMeta[] = [
  { key: "priority", track: "22px", minWidth: 22, header: "Priority" },
  { key: "id", track: "64px", minWidth: 64, header: "ID" },
  { key: "statusIcon", track: "18px", minWidth: 18, header: "Status" },
  { key: "title", track: "minmax(240px,440px)", minWidth: 240, header: "Task" },
  { key: "status", track: "minmax(120px,140px)", minWidth: 120, header: "Status" },
  { key: "client", track: "minmax(100px,132px)", minWidth: 100, header: "Client" },
  { key: "category", track: "minmax(96px,108px)", minWidth: 96, header: "Category" },
  { key: "labels", track: "minmax(140px,200px)", minWidth: 140, header: "Labels" },
  { key: "today", track: "28px", minWidth: 28, header: "Today" },
  { key: "assignee", track: "52px", minWidth: 52, header: "Assignee" },
  { key: "due", track: "78px", minWidth: 78, header: "Due date" },
  { key: "estimate", track: "64px", minWidth: 64, header: "Estimate" },
  { key: "time", track: "84px", minWidth: 84, header: "Time" },
  { key: "created", track: "72px", minWidth: 72, header: "Created" },
  { key: "activity", track: "minmax(200px,320px)", minWidth: 200, header: "Last activity" },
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

/**
 * The column a grouping already shows in its group header, so rows must not
 * repeat it (U3). Grouped by status is special-cased: the status moves to an
 * icon before the title instead of disappearing.
 */
const COLUMN_SHOWN_BY_GROUP: Partial<Record<TaskViewSpec["groupBy"], ColumnKey>> = {
  priority: "priority",
  assignee: "assignee",
  project: "client",
  client: "client",
  workCategory: "category",
  label: "labels",
}

/**
 * The visible columns, in registry order (U2/U3):
 * - The title and the star (Today) are always shown, the star before the assignees or where they would be.
 * - A column is shown when its property is in `visibleProperties`, unless the
 *   list is grouped by that property (by project/client → no Client column,
 *   by assignee → no Assignee column, …).
 * - Grouped by status with Status visible → the status renders as an icon
 *   column (`statusIcon`) right before the title instead of the Status column.
 * - `statusIcon` is derived only; listing it in `visibleProperties` has no effect.
 */
/**
 * A view inside one project (the project Tasks tab, §6.1): every row has the
 * same project and client, so the Client column, project/client grouping and
 * project/client filters would only repeat the context (U3).
 */
export type ViewContext = { projectScoped?: boolean }

export const PROJECT_CONTEXT_HIDDEN_GROUPS: ReadonlySet<TaskViewSpec["groupBy"]> = new Set(["project", "client"])
export const PROJECT_CONTEXT_HIDDEN_COLUMNS: ReadonlySet<ViewProperty> = new Set(["client"])

export function visibleColumnKeys(
  spec: Pick<TaskViewSpec, "visibleProperties" | "groupBy">,
  context: ViewContext = {},
): ColumnKey[] {
  const visible = new Set<ColumnKey>(spec.visibleProperties)
  const hiddenByGroup = COLUMN_SHOWN_BY_GROUP[spec.groupBy]
  const statusAsIcon = spec.groupBy === "status" && visible.has("status")

  return COLUMNS.map((c) => c.key).filter((key) => {
    if (key === "title" || key === "today") return true
    if (key === "statusIcon") return statusAsIcon
    if (key === "status") return visible.has("status") && !statusAsIcon
    if (context.projectScoped && PROJECT_CONTEXT_HIDDEN_COLUMNS.has(key)) return false
    return visible.has(key) && key !== hiddenByGroup
  })
}

/** `fluid`: the title takes the spare width (lists whose group totals sit at the right edge). */
export function gridTemplateFor(keys: readonly ColumnKey[], { fluid = false }: { fluid?: boolean } = {}): string {
  return keys.map((k) => (fluid && k === "title" ? "minmax(240px,1fr)" : columnMeta(k).track)).join(" ")
}

/** Tracks of the compact list beside the docked task panel; the panel shows the other properties. */
const COMPACT_TRACKS: Partial<Record<ColumnKey, string>> = {
  priority: "22px",
  statusIcon: "18px",
  title: "minmax(0,1fr)",
  today: "28px",
  assignee: "52px",
  due: "70px",
  time: "84px",
}

/**
 * The compact list's columns: the ones needed to scan (status as its icon).
 * The client moves next to the title, see `CellContext.titleDetails`.
 */
export function compactColumnKeys(keys: readonly ColumnKey[]): ColumnKey[] {
  const wanted = new Set<ColumnKey>(keys)
  if (wanted.has("status")) wanted.add("statusIcon")
  return COLUMNS.map((c) => c.key).filter((k) => wanted.has(k) && COMPACT_TRACKS[k] !== undefined)
}

/** The title keeps at least this much; other columns go first. */
const COMPACT_TITLE_MIN = 220
/** From this list width the title has room for details next to it (client, sub-task count). */
const COMPACT_DETAILS_MIN = 600
/** Dropped in this order when the list gets narrow; the open task shows them. */
const COMPACT_OPTIONAL: readonly ColumnKey[] = ["assignee", "due"]

function compactTitleWidth(keys: readonly ColumnKey[], listWidth: number): number {
  const fixed = keys.reduce((sum, k) => sum + (k === "title" ? 0 : parseInt(COMPACT_TRACKS[k] ?? "0", 10)), 0)
  return listWidth - fixed - (keys.length - 1) * COLUMN_GAP_PX - ROW_PADDING_LEFT_PX - ROW_PADDING_RIGHT_PX
}

/** The compact columns that leave a readable title at this list width, and whether details fit next to it. */
export function fitCompactColumns(keys: readonly ColumnKey[], listWidth: number): { keys: ColumnKey[]; details: boolean } {
  let fitted = compactColumnKeys(keys)
  for (const drop of COMPACT_OPTIONAL) {
    if (compactTitleWidth(fitted, listWidth) >= COMPACT_TITLE_MIN) break
    fitted = fitted.filter((k) => k !== drop)
  }
  return { keys: fitted, details: listWidth > COMPACT_DETAILS_MIN }
}

/**
 * How a list lays out its tracks: `compact` beside the docked task panel,
 * `fluid` for a list whose group totals sit at the right edge, otherwise the
 * registry's own tracks.
 */
export type ListLayout = "compact" | "fluid"

export function listTemplate(keys: readonly ColumnKey[], layout: ListLayout | undefined): string | undefined {
  if (layout === "compact") return compactTemplateFor(keys)
  return layout === "fluid" ? gridTemplateFor(keys, { fluid: true }) : undefined
}

export function compactTemplateFor(keys: readonly ColumnKey[]): string {
  return keys.map((k) => COMPACT_TRACKS[k] ?? columnMeta(k).track).join(" ")
}

/** Sum of track minimums + gaps + row padding; the table scrolls horizontally only below this. */
export function tableMinWidthFor(keys: readonly ColumnKey[]): number {
  const tracks = keys.reduce((sum, k) => sum + columnMeta(k).minWidth, 0)
  const gaps = Math.max(0, keys.length - 1) * COLUMN_GAP_PX
  return tracks + gaps + ROW_PADDING_LEFT_PX + ROW_PADDING_RIGHT_PX
}
