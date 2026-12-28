import type { Doc, Id } from "../_generated/dataModel";

/** What a sitemap is made of (docs/prd-project-start.md). Pure, shared with the client. */

export type SitemapKind = Doc<"sitemaps">["kind"];
export type SitemapJob = { key: string; name: string };

/** The jobs every page gets, by kind of project. Another kind of project adds a line here and in the schema. */
export const SITEMAP_KINDS: Record<SitemapKind, { jobs: readonly SitemapJob[] }> = {
  website: {
    jobs: [
      { key: "wireframe", name: "Wireframe" },
      { key: "copy", name: "Copy" },
      { key: "design", name: "Design" },
      { key: "web", name: "Web" },
    ],
  },
};

export const SITEMAP_PAGES_MAX = 200;
export const SITEMAP_SECTIONS_MAX = 60;
/** Home is the first. As many as Markdown has headings. */
export const SITEMAP_LEVELS_MAX = 6;
export const SITEMAP_NAME_MAX = 120;
/** Tasks made in one call (MCP_BATCH_MAX): the caller asks again while some remain. */
export const PAGE_TASKS_BATCH = 25;

/** The sections and playbooks in all page tasks of a site together. A query reads 16 MiB; the tasks' own fields and other projects need room too. */
export const PAGE_TASKS_BYTES_MAX = 4_000_000;

type TreePage = { _id: Id<"sitemapPages">; parentPageId?: Id<"sitemapPages">; sortKey: string; _creationTime: number };

export function compareSiblings(a: Pick<TreePage, "sortKey" | "_creationTime">, b: Pick<TreePage, "sortKey" | "_creationTime">): number {
  if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
  return a._creationTime - b._creationTime;
}

/** Pages as they read: each one, then what is under it. `level` is 0 for Home. */
export function inTreeOrder<P extends TreePage>(pages: readonly P[]): { page: P; level: number }[] {
  const under = new Map<Id<"sitemapPages"> | undefined, P[]>();
  for (const page of pages) under.set(page.parentPageId, [...(under.get(page.parentPageId) ?? []), page]);
  const ordered: { page: P; level: number }[] = [];
  const walk = (parentId: Id<"sitemapPages"> | undefined, level: number) => {
    for (const page of (under.get(parentId) ?? []).sort(compareSiblings)) {
      ordered.push({ page, level });
      walk(page._id, level + 1);
    }
  };
  walk(undefined, 0);
  return ordered;
}
