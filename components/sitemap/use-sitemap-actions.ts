"use client"

import { useMemo } from "react"
import { useMutation } from "convex/react"
import type { OptimisticLocalStore } from "convex/browser"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  countUnder,
  withPage,
  withPageAdded,
  withPageMoved,
  withSectionMoved,
  withoutPage,
  type PageId,
  type PagePlace,
  type SitemapPage,
} from "@/components/sitemap/sitemap-tree"
import { useLatest } from "@/lib/hooks/use-latest"
import { toastError } from "@/lib/toast-helpers"
import { plural } from "@/components/task-view/use-set-status"

/** A page or section shown before the server answered: it has no id to act on yet, so its card waits. */
const NEW = "new:"
export const isNew = (id: string) => id.startsWith(NEW)
const newId = () => NEW + crypto.randomUUID()

const NOT_SAVED = "The sitemap could not be changed"

/** Every change to the sitemap: on screen at once, taken back when the server refuses it. The functions stay the same. */
export function useSitemapActions(projectId: Id<"projects">, pages: readonly SitemapPage[]) {
  const latest = useLatest(pages)
  const add = useMutation(api.sitemap.pages.add)
  const rename = useMutation(api.sitemap.pages.rename)
  const move = useMutation(api.sitemap.pages.move)
  const duplicate = useMutation(api.sitemap.pages.duplicate)
  const remove = useMutation(api.sitemap.pages.remove)
  const restore = useMutation(api.sitemap.pages.restore)
  const addSection = useMutation(api.sitemap.pages.addSection)
  const renameSection = useMutation(api.sitemap.pages.renameSection)
  const moveSection = useMutation(api.sitemap.pages.moveSection)
  const removeSection = useMutation(api.sitemap.pages.removeSection)

  return useMemo(() => {
    const edit = (store: OptimisticLocalStore, change: (pages: SitemapPage[]) => SitemapPage[]) => {
      const view = store.getQuery(api.sitemap.pages.get, { projectId })
      if (view && view !== "closed") store.setQuery(api.sitemap.pages.get, { projectId }, { ...view, pages: change(view.pages) })
    }
    const run = (saving: Promise<unknown>) => void saving.catch((error) => toastError(error, NOT_SAVED))
    const find = (pageId: PageId) => latest.current.find((page) => page._id === pageId)

    return {
      /** The new page's id once it is saved; null when the server refused it. */
      addPage: async (parentPageId: PageId, name: string): Promise<PageId | null> => {
        const _id = newId() as PageId
        const saving = add.withOptimisticUpdate((store, args) => edit(store, (all) => withPageAdded(all, args.parentPageId, { _id, name: args.name })))({ parentPageId, name })
        run(saving)
        return await saving.catch(() => null)
      },
      renamePage: (pageId: PageId, name: string) =>
        run(rename.withOptimisticUpdate((store, args) => edit(store, (all) => withPage(all, args.pageId, () => ({ name: args.name }))))({ pageId, name })),
      movePage: (pageId: PageId, place: PagePlace) =>
        run(move.withOptimisticUpdate((store, args) => edit(store, (all) => withPageMoved(all, args.pageId, args)))({ pageId, ...place })),
      duplicatePage: (pageId: PageId) => run(duplicate({ pageId })),
      removePage: (pageId: PageId) => {
        const page = find(pageId)
        if (!page) return
        const under = countUnder(latest.current, pageId)
        const from = latest.current.indexOf(page)
        const hadTasks = latest.current.slice(from, from + under + 1).some((p) => p.made.length > 0)
        const removing = remove.withOptimisticUpdate((store, args) => edit(store, (all) => withoutPage(all, args.pageId)))({ pageId })
        run(removing.then(() =>
          toast(`${page.name}${under ? ` and ${plural(under, "page")} under it` : ""} deleted`, {
            description: hadTasks ? "The tasks stay." : undefined,
            action: { label: "Undo", onClick: () => run(restore({ pageId })) },
          }),
        ))
      },
      addSection: (pageId: PageId, name: string, index?: number) => {
        const id = newId()
        run(
          addSection.withOptimisticUpdate((store, args) =>
            edit(store, (all) =>
              withPage(all, args.pageId, ({ sections }) => ({ sections: sections.toSpliced(args.index ?? sections.length, 0, { id, name: args.name }) })),
            ),
          )({ pageId, name, index }),
        )
      },
      renameSection: (pageId: PageId, sectionId: string, name: string) =>
        run(
          renameSection.withOptimisticUpdate((store, args) =>
            edit(store, (all) => withPage(all, args.pageId, ({ sections }) => ({ sections: sections.map((s) => (s.id === args.sectionId ? { ...s, name: args.name } : s)) }))),
          )({ pageId, sectionId, name }),
        ),
      moveSection: (pageId: PageId, sectionId: string, toPageId: PageId, index: number) =>
        run(
          moveSection.withOptimisticUpdate((store, args) => edit(store, (all) => withSectionMoved(all, args.pageId, args.sectionId, args.toPageId, args.index)))({ pageId, sectionId, toPageId, index }),
        ),
      removeSection: (pageId: PageId, sectionId: string) => {
        const sections = find(pageId)?.sections ?? []
        const index = sections.findIndex((s) => s.id === sectionId)
        if (index < 0) return
        const { name } = sections[index]
        const removing = removeSection.withOptimisticUpdate((store, args) =>
          edit(store, (all) => withPage(all, args.pageId, (page) => ({ sections: page.sections.filter((s) => s.id !== args.sectionId) }))),
        )({ pageId, sectionId })
        run(removing.then(() => toast(`${name} deleted`, { action: { label: "Undo", onClick: () => run(addSection({ pageId, name, index })) } })))
      },
    }
  }, [projectId, latest, add, rename, move, duplicate, remove, restore, addSection, renameSection, moveSection, removeSection])
}

export type SitemapActions = ReturnType<typeof useSitemapActions>
