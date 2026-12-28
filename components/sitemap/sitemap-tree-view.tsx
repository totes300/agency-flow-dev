"use client"

import type { ReactNode } from "react"
import { FileIcon } from "lucide-react"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { NameField } from "@/components/sitemap/name-field"
import { CARD_CLASS, PageCard, nodeKey, type CardDrop, type Dragged, type Editing, type SitemapEditor } from "@/components/sitemap/page-card"
import { canHaveChildren, levelsUnder, type PageId, type PageNode } from "@/components/sitemap/sitemap-tree"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type TreeProps = {
  editor: SitemapEditor | null
  editing: Editing | null
  dragged: Dragged | null
  drop: { pageId: PageId; show: CardDrop } | null
}

/**
 * Home on top, the first level in a row under it, everything deeper stacked
 * under its parent on an elbow line. `narrow`: one column, all of it stacked.
 */
export function SitemapTree({ home, narrow, ...tree }: TreeProps & { home: PageNode; narrow: boolean }) {
  if (narrow) {
    return (
      <div>
        <Card node={home} tree={tree} />
        <Stack node={home} tree={tree} />
      </div>
    )
  }
  const adding = addingUnder(tree, home)
  const columns: { key: string; content: ReactNode }[] = home.children.map((child) => ({
    key: child.page._id,
    content: (
      <>
        <Card node={child} tree={tree} inRow />
        <Stack node={child} tree={tree} />
      </>
    ),
  }))
  if (adding) columns.push({ key: "new", content: adding })
  // The last column's stack sticks out on the right: Home stays above the cards.
  const overhang = home.children.length > 0 && !adding ? levelsUnder(home.children[home.children.length - 1]) * 20 : 0
  return (
    <div>
      <div className="flex flex-col items-center" style={{ paddingRight: overhang }}>
        <Card node={home} tree={tree} />
        {tree.editor ? (
          <>
            <span className="h-2.5 border-l border-connector" />
            <AddPageButton node={home} editor={tree.editor} />
          </>
        ) : null}
        {columns.length > 0 ? <span className="h-4 border-l border-connector" /> : null}
      </div>
      {columns.length > 0 ? (
        <ul className="flex items-start justify-center gap-6">
          {columns.map(({ key, content }, at) => (
            <li key={key} className="relative shrink-0 pt-5">
              <Rail first={at === 0} last={at === columns.length - 1} />
              {content}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** The bar over the first level, with a leg down to each card's middle (13 = half a card). */
function Rail({ first, last }: { first: boolean; last: boolean }) {
  if (first && last) return <span className="absolute top-0 left-26 h-5 border-l border-connector" />
  if (first) return <span className="absolute top-0 -right-6 left-26 h-5 rounded-tl-xl border-t border-l border-connector" />
  if (last) return <span className="absolute top-0 left-0 h-5 w-26 rounded-tr-xl border-t border-r border-connector" />
  return (
    <>
      <span className="absolute top-0 -right-6 left-0 border-t border-connector" />
      <span className="absolute top-0 left-26 h-5 border-l border-connector" />
    </>
  )
}

/** The pages under a page; the line ends in the button that adds one more. */
function Stack({ node, tree }: { node: PageNode; tree: TreeProps }) {
  const adding = addingUnder(tree, node)
  const canAdd = tree.editor !== null && canHaveChildren(node.page)
  const rows: { key: string; content: ReactNode }[] = node.children.map((child) => ({
    key: child.page._id,
    content: (
      <>
        <Card node={child} tree={tree} />
        <Stack node={child} tree={tree} />
      </>
    ),
  }))
  if (adding) rows.push({ key: "new", content: adding })
  return (
    <>
      {rows.length > 0 ? (
        <ul>
          {rows.map(({ key, content }, at) => (
            <li key={key} className="relative pt-3 pl-5 md:w-max">
              <span className="absolute top-0 left-3 h-8.5 w-2 rounded-bl-lg border-b border-l border-connector" />
              {at < rows.length - 1 || canAdd ? <span className="absolute inset-y-0 left-3 border-l border-connector" /> : null}
              {content}
            </li>
          ))}
        </ul>
      ) : null}
      {canAdd && tree.editor ? (
        <div className="relative pt-2.5">
          <span className="absolute top-0 left-3 h-2.5 border-l border-connector" />
          <AddPageButton node={node} editor={tree.editor} />
        </div>
      ) : null}
    </>
  )
}

function AddPageButton({ node, editor }: { node: PageNode; editor: SitemapEditor }) {
  const label = `Add a page under ${node.page.name}`
  return (
    <Button variant="outline" size="icon-xs" shape="pill" className="relative text-muted-foreground" aria-label={label} title={label} onClick={() => editor.edit({ newPageUnder: node.page._id })}>
      <PlusNavIcon />
    </Button>
  )
}

function addingUnder({ editor, editing }: TreeProps, node: PageNode): ReactNode {
  if (!editor || !editing || !("newPageUnder" in editing) || editing.newPageUnder !== node.page._id) return null
  return (
    <div className={cn(CARD_CLASS)}>
      <div className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold ring-2 ring-ring/40 max-md:h-9">
        <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <NameField label="Page name" onSave={(name) => void editor.actions.addPage(node.page._id, name).then((id) => id && editor.moveFocus(nodeKey(node.page._id), nodeKey(id)))} onClose={(byKey) => editor.close(byKey ? nodeKey(node.page._id) : null)} />
      </div>
    </div>
  )
}

function Card({ node: { page }, tree: { editor, editing, dragged, drop }, inRow = false }: { node: PageNode; tree: TreeProps; inRow?: boolean }) {
  const mine = editing && "pageId" in editing && editing.pageId === page._id ? editing : null
  return (
    <PageCard
      page={page}
      editor={editor}
      inRow={inRow}
      editing={mine ? (mine.sectionId ? { sectionId: mine.sectionId } : "name") : editing && "newSectionOf" in editing && editing.newSectionOf === page._id ? "new" : null}
      drop={drop?.pageId === page._id ? drop.show : null}
      dragged={dragged?.pageId === page._id ? (dragged.sectionId ? { sectionId: dragged.sectionId } : "page") : null}
    />
  )
}
