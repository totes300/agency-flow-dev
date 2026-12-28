import type { Id } from "@/convex/_generated/dataModel"
import type { PageTaskRow } from "@/convex/sitemap/read"
import type { TaskCategory } from "@/convex/tasks/model"

/** Rows of the project's "By page" view (docs/prd-project-start.md §5): folding, tree lines and counts. Pure. */

type PageId = Id<"sitemapPages">
type TaskId = Id<"tasks">

/** Pages this deep hang on a line under their parent. Home is 0, the pages of the menu are 1. */
const FIRST_NESTED_LEVEL = 2

export type PageLine = {
  row: PageTaskRow
  /** One per nested level: whether that level's line goes on below this row. Empty for Home and the pages right under it. */
  trail: boolean[]
  folds: boolean
  folded: boolean
  /** Every page under it. */
  under: number
}

/** The pages on screen in tree order, and the deleted ones that still have tasks. Home never folds: it would hide everything. */
export function pageLines(rows: readonly PageTaskRow[], isFolded: (pageId: PageId) => boolean): { pages: PageLine[]; removed: PageTaskRow[] } {
  const live = rows.filter((row) => !row.removed)
  const lastUnder = new Map(live.map((row) => [row.parentPageId, row.pageId]))
  const pages: PageLine[] = []
  /** By level, whether the page above on that level has a sibling further down. */
  const goesOn: boolean[] = []
  let hiddenBelow = Infinity

  live.forEach((row, i) => {
    goesOn.length = row.level
    goesOn.push(lastUnder.get(row.parentPageId) !== row.pageId)
    if (row.level > hiddenBelow) return
    const end = live.findIndex((other, j) => j > i && other.level <= row.level)
    const under = (end === -1 ? live.length : end) - i - 1
    const folds = row.level > 0 && under > 0
    const folded = folds && isFolded(row.pageId)
    hiddenBelow = folded ? row.level : Infinity
    pages.push({ row, trail: goesOn.slice(FIRST_NESTED_LEVEL), folds, folded, under })
  })
  return { pages, removed: rows.filter((row) => row.removed) }
}

/** The tasks on screen, page by page. */
export function pageTaskOrder({ pages, removed }: ReturnType<typeof pageLines>): TaskId[] {
  return [...pages.map((line) => line.row), ...removed].flatMap((row) =>
    row.cells.flatMap((cell) => (cell.state === "task" ? cell.task._id : [])),
  )
}

/** Done of the page's jobs. A canceled task is no longer one of them. */
export function pageProgress(row: PageTaskRow, categoryOf: (taskId: TaskId) => TaskCategory | null): { done: number; total: number } {
  const categories = row.cells.map((cell) => (cell.state === "task" ? categoryOf(cell.task._id) : null))
  return {
    done: categories.filter((category) => category === "completed").length,
    total: categories.filter((category) => category !== "canceled").length,
  }
}
