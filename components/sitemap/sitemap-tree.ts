import type { Id } from "@/convex/_generated/dataModel"
import { SITEMAP_LEVELS_MAX } from "@/convex/sitemap/model"
import type { SitemapView } from "@/convex/sitemap/read"

/** The sitemap's page list (tree order, each with its level) as the editor reads and changes it. Pure. */

export type SitemapPage = SitemapView["pages"][number]
export type PageId = Id<"sitemapPages">
export type PageNode = { page: SitemapPage; children: PageNode[] }

/** Where a dragged page would land: `beforeId` absent = last under the parent. */
export type PagePlace = { parentPageId: PageId; beforeId?: PageId }

/** Home with everything under it. */
export function buildTree(pages: readonly SitemapPage[]): PageNode | null {
  const nodes = new Map<PageId, PageNode>(pages.map((page) => [page._id, { page, children: [] }]))
  let home: PageNode | null = null
  for (const node of nodes.values()) {
    const parent = node.page.parentPageId ? nodes.get(node.page.parentPageId) : undefined
    if (parent) parent.children.push(node)
    else home ??= node
  }
  return home
}

/** How many levels hang under a node. */
export const levelsUnder = (node: PageNode): number => (node.children.length ? 1 + Math.max(...node.children.map(levelsUnder)) : 0)

/** A page and those under it: one stretch of the list. */
function stretch(pages: readonly SitemapPage[], pageId: PageId): [from: number, to: number] {
  const from = pages.findIndex((page) => page._id === pageId)
  if (from < 0) return [0, 0]
  let to = from + 1
  while (to < pages.length && pages[to].level > pages[from].level) to++
  return [from, to]
}

export const countUnder = (pages: readonly SitemapPage[], pageId: PageId): number => {
  const [from, to] = stretch(pages, pageId)
  return Math.max(0, to - from - 1)
}

export const siblingsOf = (pages: readonly SitemapPage[], page: SitemapPage): SitemapPage[] =>
  pages.filter((other) => other.parentPageId === page.parentPageId)

export const canHaveChildren = (page: SitemapPage): boolean => page.level + 1 < SITEMAP_LEVELS_MAX

/** Whether a page, with all under it, fits below another. */
export function canGoUnder(pages: readonly SitemapPage[], pageId: PageId, parentId: PageId): boolean {
  const [from, to] = stretch(pages, pageId)
  const target = pages.findIndex((page) => page._id === parentId)
  if (from === to || from === 0 || target < 0 || (target >= from && target < to)) return false
  const depth = Math.max(...pages.slice(from, to).map((page) => page.level)) - pages[from].level
  return pages[target].level + 1 + depth < SITEMAP_LEVELS_MAX
}

/** The place a drop on `targetId` means, or null when it cannot go there or would change nothing. */
export function placeFor(pages: readonly SitemapPage[], pageId: PageId, targetId: PageId, side: "before" | "after" | "into"): PagePlace | null {
  const page = pages.find((p) => p._id === pageId)
  const target = pages.find((p) => p._id === targetId)
  if (!page || !target) return null
  if (side === "into") {
    if (!canGoUnder(pages, pageId, targetId)) return null
    return page.parentPageId === targetId && siblingsOf(pages, page).at(-1) === page ? null : { parentPageId: targetId }
  }
  const parentPageId = target.parentPageId
  if (!parentPageId || pageId === targetId || !canGoUnder(pages, pageId, parentPageId)) return null
  const siblings = siblingsOf(pages, target)
  const at = siblings.indexOf(target) + (side === "after" ? 1 : 0)
  const before = siblings[at]
  // Right before or right after itself: where it already is.
  if (before === page || siblings[at - 1] === page) return null
  return before ? { parentPageId, beforeId: before._id } : { parentPageId }
}

/** One place up or down among its siblings. */
export function placeBeside(pages: readonly SitemapPage[], pageId: PageId, by: 1 | -1): PagePlace | null {
  const page = pages.find((p) => p._id === pageId)
  if (!page?.parentPageId) return null
  const siblings = siblingsOf(pages, page)
  const other = siblings[siblings.indexOf(page) + by]
  return other ? placeFor(pages, pageId, other._id, by < 0 ? "before" : "after") : null
}

export function withPageMoved(pages: readonly SitemapPage[], pageId: PageId, { parentPageId, beforeId }: PagePlace): SitemapPage[] {
  if (!canGoUnder(pages, pageId, parentPageId) || beforeId === pageId) return [...pages]
  const [from, to] = stretch(pages, pageId)
  const rest = [...pages.slice(0, from), ...pages.slice(to)]
  const parent = rest.find((page) => page._id === parentPageId)
  if (!parent) return [...pages]
  const shift = parent.level + 1 - pages[from].level
  const moved = pages.slice(from, to).map((page) => ({ ...page, level: page.level + shift }))
  moved[0] = { ...moved[0], parentPageId }
  const at = beforeId ? rest.findIndex((page) => page._id === beforeId) : -1
  rest.splice(at < 0 ? stretch(rest, parentPageId)[1] : at, 0, ...moved)
  return rest
}

export function withPageAdded(pages: readonly SitemapPage[], parentPageId: PageId, page: { _id: PageId; name: string }): SitemapPage[] {
  const parent = pages.find((p) => p._id === parentPageId)
  if (!parent) return [...pages]
  const next = [...pages]
  next.splice(stretch(pages, parentPageId)[1], 0, { ...page, parentPageId, level: parent.level + 1, sections: [], made: [] })
  return next
}

export function withoutPage(pages: readonly SitemapPage[], pageId: PageId): SitemapPage[] {
  const [from, to] = stretch(pages, pageId)
  return [...pages.slice(0, from), ...pages.slice(to)]
}

export const withPage = (pages: readonly SitemapPage[], pageId: PageId, change: (page: SitemapPage) => Partial<SitemapPage>): SitemapPage[] =>
  pages.map((page) => (page._id === pageId ? { ...page, ...change(page) } : page))

/** `index` counts in the target page without the moved section, as the server does. */
export function withSectionMoved(pages: readonly SitemapPage[], pageId: PageId, sectionId: string, toPageId: PageId, index: number): SitemapPage[] {
  const section = pages.find((page) => page._id === pageId)?.sections.find((s) => s.id === sectionId)
  if (!section) return [...pages]
  const taken = withPage(pages, pageId, (page) => ({ sections: page.sections.filter((s) => s !== section) }))
  return withPage(taken, toPageId, (page) => ({ sections: page.sections.toSpliced(index, 0, section) }))
}

/** What the bar above the canvas says and offers. `jobs`: the keys of those every page gets. */
export function taskState(pages: readonly SitemapPage[], jobs: readonly string[]): { pages: number; tasks: number; unmade: SitemapPage[]; missingTasks: number } {
  const missing = (page: SitemapPage) => jobs.filter((job) => !page.made.includes(job)).length
  return {
    pages: pages.length,
    tasks: pages.reduce((sum, page) => sum + page.made.length, 0),
    unmade: pages.filter((page) => missing(page) > 0),
    missingTasks: pages.reduce((sum, page) => sum + missing(page), 0),
  }
}

/** The jobs this project does. */
export const jobsOn = (sitemap: Pick<SitemapView, "jobs">): string[] => sitemap.jobs.flatMap((job) => (job.off ? [] : job.key))
