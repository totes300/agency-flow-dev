"use client"

import { memo, type ReactNode } from "react"
import { useDraggable } from "@dnd-kit/react"
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CopyIcon, CornerDownRightIcon, FileIcon, HouseIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { MoreNavIcon, PlusNavIcon } from "@/components/icons/nav-icons"
import { NameField } from "@/components/sitemap/name-field"
import { canHaveChildren, type PagePlace, type PageId, type SitemapPage } from "@/components/sitemap/sitemap-tree"
import { isNew, type SitemapActions } from "@/components/sitemap/use-sitemap-actions"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SITEMAP_SECTIONS_MAX } from "@/convex/sitemap/model"
import { cn } from "@/lib/utils"

/** What is being typed: a name, a new section of a page, or a new page under one. */
export type Editing = { pageId: PageId; sectionId?: string } | { newSectionOf: PageId } | { newPageUnder: PageId }

/** What is dragged; a page's key is its id. */
export type Dragged = { pageId: PageId; sectionId?: string }

export type CardDrop = { side: "before" | "after" | "into" } | { index: number }

/** The editor's handlers. One object for the life of the editor, so cards stay memoised. */
export type SitemapEditor = {
  actions: SitemapActions
  edit: (editing: Editing | null) => void
  /** Closes the field; the focus goes back to `node` when a key closed it. */
  close: (node: string | null) => void
  /** Pages this one can go under, with their depth. */
  moveTargets: (pageId: PageId) => { page: SitemapPage; allowed: boolean }[]
  /** From one name to another, unless the person has gone elsewhere. */
  moveFocus: (from: string, to: string) => void
  /** Where one place up or down among its siblings is; null at the end. */
  step: (pageId: PageId, by: 1 | -1) => PagePlace | null
}

/** The key of a name on the canvas, for focus and the arrow keys. */
export const nodeKey = (pageId: PageId, sectionId?: string) => (sectionId ? `${pageId}/${sectionId}` : pageId)

export const CARD_CLASS = "surface-float relative w-52 rounded-xl p-1.5 max-md:w-auto"
const HEAD_CLASS = "group/head flex h-8 items-center gap-1.5 rounded-lg pl-2 text-sm font-semibold max-md:h-9"
const SECTION_CLASS = "group/section relative mt-1 flex h-7 items-center rounded-md bg-muted-subtle pl-2.5 text-ui max-md:h-9"
const FIELD_CLASS = "bg-card pr-2 ring-2 ring-ring/40"
/** Shown when the row is pointed at or holds the focus; always on touch. */
const MENU_BUTTON_CLASS = "opacity-0 transition-opacity focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"

type Props = {
  page: SitemapPage
  /** Null for those who may only look (an archived project). */
  editor: SitemapEditor | null
  editing: "name" | "new" | { sectionId: string } | null
  drop: CardDrop | null
  /** This page, or the one of its sections with this id, is being dragged. */
  dragged: "page" | { sectionId: string } | null
  /** Its siblings stand beside it (the first level), not under it. */
  inRow: boolean
}

export const PageCard = memo(PageCardView, (a, b) =>
  a.editor === b.editor && a.inRow === b.inRow && same(a.editing, b.editing) && same(a.drop, b.drop) && same(a.dragged, b.dragged) && same(a.page, b.page),
)

/** Small plain values: a changed sitemap brings new objects for the pages that stayed the same. */
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

function PageCardView({ page, editor, editing, drop, dragged, inRow }: Props) {
  const key = nodeKey(page._id)
  const side = drop && "side" in drop ? drop.side : null
  const index = drop && "index" in drop ? drop.index : null
  return (
    <div data-page={page._id} inert={isNew(page._id)} className={cn(CARD_CLASS, "transition-opacity", side === "into" && "bg-primary/10 ring-2 ring-primary", dragged === "page" && "opacity-40")}>
      {side === "before" || side === "after" ? <PageDropLine inRow={inRow} side={side} /> : null}
      <div className={cn(HEAD_CLASS, editing === "name" && FIELD_CLASS)}>
        {page.level === 0 ? <HouseIcon className="size-3.5 shrink-0 text-muted-foreground" /> : <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />}
        {editor && editing === "name" ? (
          <NameField name={page.name} label="Page name" onSave={(name) => editor.actions.renamePage(page._id, name)} onClose={(byKey) => editor.close(byKey ? key : null)} />
        ) : (
          <>
            <NodeName node={key} name={page.name} drag={editor && page.level > 0 ? { pageId: page._id } : null} onEdit={editor ? () => editor.edit({ pageId: page._id }) : undefined} />
            {editor ? <PageMenu page={page} editor={editor} inRow={inRow} /> : null}
          </>
        )}
      </div>
      <ul aria-label={`Sections of ${page.name}`}>
        {page.sections.map((section, at) => (
          <SectionRow
            key={section.id}
            page={page}
            section={section}
            at={at}
            editor={editor}
            editing={typeof editing === "object" && editing?.sectionId === section.id}
            faded={typeof dragged === "object" && dragged?.sectionId === section.id}
            line={index === at ? "above" : index === page.sections.length && at === index - 1 ? "below" : null}
          />
        ))}
      </ul>
      {index === 0 && page.sections.length === 0 ? <div className="mt-1 h-0.5 rounded-full bg-primary" /> : null}
      {editor ? (
        editing === "new" ? (
          <div className={cn(SECTION_CLASS, FIELD_CLASS)}>
            <NameField another label="Section name" onSave={(name) => editor.actions.addSection(page._id, name)} onClose={(byKey) => editor.close(byKey ? key : null)} />
          </div>
        ) : page.sections.length < SITEMAP_SECTIONS_MAX ? (
          <Button variant="dashed" size="sm" className="mt-1 w-full max-md:h-9" aria-label={`Add a section to ${page.name}`} onClick={() => editor.edit({ newSectionOf: page._id })}>
            <PlusNavIcon />
            Section
          </Button>
        ) : null
      ) : null}
    </div>
  )
}

/** Where a page lands: between two columns of the first level, or between two cards of a stack. */
function PageDropLine({ inRow, side }: { inRow: boolean; side: "before" | "after" }) {
  return (
    <span
      className={cn(
        "absolute rounded-full bg-primary",
        inRow ? "inset-y-0 w-0.5" : "inset-x-0 h-0.5",
        inRow ? (side === "before" ? "-left-3.5" : "-right-3.5") : side === "before" ? "-top-2" : "-bottom-2",
      )}
    />
  )
}

function SectionRow({
  page,
  section,
  at,
  editor,
  editing,
  faded,
  line,
}: {
  page: SitemapPage
  section: { id: string; name: string }
  at: number
  editor: SitemapEditor | null
  editing: boolean
  faded: boolean
  line: "above" | "below" | null
}) {
  const key = nodeKey(page._id, section.id)
  if (editor && editing) {
    return (
      <li className={cn(SECTION_CLASS, FIELD_CLASS)}>
        <NameField name={section.name} label="Section name" onSave={(name) => editor.actions.renameSection(page._id, section.id, name)} onClose={(byKey) => editor.close(byKey ? key : null)} />
      </li>
    )
  }
  return (
    <li data-section inert={isNew(section.id)} className={cn(SECTION_CLASS, faded && "opacity-40")}>
      {line ? <span className={cn("absolute inset-x-0 h-0.5 rounded-full bg-primary", line === "above" ? "-top-0.75" : "-bottom-0.75")} /> : null}
      <NodeName node={key} name={section.name} drag={editor ? { pageId: page._id, sectionId: section.id } : null} onEdit={editor ? () => editor.edit({ pageId: page._id, sectionId: section.id }) : undefined} />
      {editor ? (
        <NodeMenu name={section.name} className="group-hover/section:opacity-100">
          <DropdownMenuItem onSelect={() => editor.edit({ pageId: page._id, sectionId: section.id })}>
            <PencilIcon />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem disabled={at === 0} onSelect={() => editor.actions.moveSection(page._id, section.id, page._id, at - 1)}>
            <ArrowUpIcon />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={at === page.sections.length - 1} onSelect={() => editor.actions.moveSection(page._id, section.id, page._id, at + 1)}>
            <ArrowDownIcon />
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => editor.actions.removeSection(page._id, section.id)}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </NodeMenu>
      ) : null}
    </li>
  )
}

/** A name: click to change it, hold and pull to move what it names. */
function NodeName({ node, name, drag, onEdit }: { node: string; name: string; drag: Dragged | null; onEdit?: () => void }) {
  const { ref } = useDraggable({ id: node, data: drag ?? undefined, disabled: !drag })
  if (!onEdit) return <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
  return (
    <button ref={ref} type="button" data-node={node} title={name} className="h-full min-w-0 flex-1 cursor-text truncate rounded-sm text-left focus-ring" onClick={onEdit}>
      {name}
    </button>
  )
}

function NodeMenu({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="quiet" size="icon-xs" aria-label={`Menu of ${name}`} className={cn(MENU_BUTTON_CLASS, className)}>
          <MoreNavIcon />
        </Button>
      </DropdownMenuTrigger>
      {/* A choice may have opened a field: the focus stays there, or it would close again. */}
      <DropdownMenuContent align="start" className="w-48" onCloseAutoFocus={(event) => document.activeElement instanceof HTMLInputElement && event.preventDefault()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PageMenu({ page, editor, inRow }: { page: SitemapPage; editor: SitemapEditor; inRow: boolean }) {
  const home = page.level === 0
  return (
    <NodeMenu name={page.name} className="group-hover/head:opacity-100">
      <DropdownMenuItem onSelect={() => editor.edit({ pageId: page._id })}>
        <PencilIcon />
        Rename
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!canHaveChildren(page)} onSelect={() => editor.edit({ newPageUnder: page._id })}>
        <PlusIcon />
        Add page under
      </DropdownMenuItem>
      {home ? null : (
        <>
          <MoveStep page={page} editor={editor} by={-1} inRow={inRow} />
          <MoveStep page={page} editor={editor} by={1} inRow={inRow} />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <CornerDownRightIcon className="text-current" />
              Move to…
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 w-56 overflow-y-auto">
              <MoveTargets page={page} editor={editor} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => editor.actions.duplicatePage(page._id)}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => editor.actions.removePage(page._id)}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </>
      )}
    </NodeMenu>
  )
}

/** One place among its siblings: they stand beside it on the first level, under it below. Mounted with the open menu only. */
function MoveStep({ page, editor, by, inRow }: { page: SitemapPage; editor: SitemapEditor; by: 1 | -1; inRow: boolean }) {
  const place = editor.step(page._id, by)
  const Icon = inRow ? (by < 0 ? ArrowLeftIcon : ArrowRightIcon) : by < 0 ? ArrowUpIcon : ArrowDownIcon
  return (
    <DropdownMenuItem disabled={!place} onSelect={() => place && editor.actions.movePage(page._id, place)}>
      <Icon />
      Move {inRow ? (by < 0 ? "left" : "right") : by < 0 ? "up" : "down"}
    </DropdownMenuItem>
  )
}

/** Mounted with the open submenu only, so the list is worked out when it is needed. */
function MoveTargets({ page, editor }: { page: SitemapPage; editor: SitemapEditor }) {
  return editor.moveTargets(page._id).filter((target) => !isNew(target.page._id)).map(({ page: target, allowed }) => (
    <DropdownMenuItem key={target._id} disabled={!allowed} onSelect={() => editor.actions.movePage(page._id, { parentPageId: target._id })}>
      <span className="truncate" style={{ paddingLeft: target.level * 12 }}>
        {target.name}
      </span>
    </DropdownMenuItem>
  ))
}
