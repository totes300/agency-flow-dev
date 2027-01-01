"use client"

import { useState, type DragEvent, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { DocRow, PlaceInput } from "@/convex/docs/pages"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocMenu } from "@/components/docs/doc-menu"
import { useLibrary, type MoveTarget } from "@/components/docs/library-provider"
import {
  ChevronDownNavIcon,
  ChevronRightNavIcon,
  ClientsNavIcon,
  ClockNavIcon,
  ComposeIcon,
  LockNavIcon,
  MoreNavIcon,
  PlusNavIcon,
  ProjectsNavIcon,
  SearchNavIcon,
} from "@/components/icons/nav-icons"
import { RecentCalls } from "@/components/mails/calls-list"
import { useStartPlaybooks } from "@/components/playbooks/use-start-playbooks"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useChildren } from "@/components/docs/use-children"
import { shortDate } from "@/lib/docs/dates"
import { MAIL_SOURCE } from "@/lib/docs/mail"
import { docHref, docLabel, placeHref, placeKey, readersText, type DocWhere } from "@/lib/docs/places"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { cn } from "@/lib/utils"

type Drop = "in" | "before" | "after"

const INDENT = 14

/** One line of the tree: arrow, name, and what shows on hover. */
function TreeRow({
  level,
  href,
  onOpen,
  label,
  icon,
  open,
  onToggle,
  current,
  isAround = false,
  trailing,
  drop,
  className,
  ...drag
}: {
  level: number
  /** Without it the row is a button (`onOpen`): its page is not there yet. */
  href?: string
  onOpen?: () => void
  label: string
  icon: ReactNode
  /** Undefined when nothing can be inside. */
  open?: boolean
  onToggle?: () => void
  current: boolean
  /** The open page is one of those behind this row, which the tree does not list. */
  isAround?: boolean
  trailing?: ReactNode
  drop?: Drop | null
  className?: string
} & Pick<React.ComponentProps<"div">, "draggable" | "onDragStart" | "onDragEnd" | "onDragOver" | "onDragLeave" | "onDrop">) {
  const target = "focus-ring flex h-full min-w-0 flex-1 items-center gap-2 rounded-md"
  const inner = (
    <>
      {icon}
      <span className="truncate">{label}</span>
    </>
  )
  return (
    <div
      {...drag}
      // The indent grows with the depth of the page.
      style={{ paddingLeft: level * INDENT }}
      className={cn(
        "group/tree relative flex h-9 items-center rounded-md pr-1 text-ui hover:bg-muted md:h-8",
        (current || isAround) && "bg-accent font-medium hover:bg-accent",
        drop === "in" && "bg-primary/10 hover:bg-primary/10",
        className,
      )}
    >
      {drop === "before" || drop === "after" ? (
        <span aria-hidden className={cn("pointer-events-none absolute right-1 left-2 h-0.5 rounded-full bg-primary", drop === "before" ? "-top-px" : "-bottom-px")} />
      ) : null}
      {onToggle ? (
        <Button variant="quiet" size="icon-xs" className="shrink-0" aria-label={`Pages inside ${label}`} aria-expanded={open} onClick={onToggle}>
          {open ? <ChevronDownNavIcon /> : <ChevronRightNavIcon />}
        </Button>
      ) : (
        <span className="w-6 shrink-0" />
      )}
      {href ? (
        <Link href={href} title={label} draggable={false} aria-current={current ? "page" : isAround ? "true" : undefined} className={target}>
          {inner}
        </Link>
      ) : (
        <button type="button" onClick={onOpen} className={target}>
          {inner}
        </button>
      )}
      {trailing}
    </div>
  )
}

function RowButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  return (
    <Button variant="quiet" size="icon-xs" className="reveal shrink-0 group-hover/tree:opacity-100" aria-label={label} title={label} onClick={onClick}>
      {children}
    </Button>
  )
}

function dropAt(event: DragEvent<HTMLElement>): Drop {
  const box = event.currentTarget.getBoundingClientRect()
  const y = (event.clientY - box.top) / box.height
  return y < 0.28 ? "before" : y > 0.72 ? "after" : "in"
}

function DocNode({ doc, level, where, showDate }: { doc: DocRow; level: number; where: Omit<DocWhere, "above">; showDate?: boolean }) {
  const library = useLibrary()
  const pathname = usePathname()
  const [drop, setDrop] = useState<Drop | null>(null)
  const { dragged } = library
  // Hundreds of calls and emails are no part of the tree: they have a page to look through and to search.
  const isLine = doc.isCalls && !showDate
  const open = library.isOpen(doc._id) && doc.hasChildren && !isLine
  const isAround = useIsAround(isLine ? doc._id : null)
  const label = docLabel(doc)
  const canDrop = dragged !== null && dragged._id !== doc._id

  const target = (at: Drop): MoveTarget => ({
    place: doc.place,
    name: at === "in" ? label : "here",
    readers: readersText(where, doc.locked),
    ...(at === "in" ? { parentDocId: doc._id } : { parentDocId: doc.parentDocId ?? undefined, [at === "before" ? "beforeId" : "afterId"]: doc._id }),
  })

  return (
    <li>
      <TreeRow
        level={level}
        href={docHref(doc._id)}
        label={label}
        icon={<DocIcon source={doc.isCalls ? MAIL_SOURCE : doc.callSource} />}
        open={open}
        isAround={isAround}
        onToggle={doc.hasChildren && !isLine ? () => library.toggle(doc._id) : undefined}
        current={pathname === docHref(doc._id)}
        drop={drop}
        draggable
        onDragStart={(event) => {
          event.stopPropagation()
          event.dataTransfer.effectAllowed = "move"
          event.dataTransfer.setData("text/plain", label)
          library.setDragged(doc)
        }}
        onDragEnd={() => library.setDragged(null)}
        onDragOver={(event) => {
          if (!canDrop) return
          event.preventDefault()
          event.stopPropagation()
          setDrop(dropAt(event))
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setDrop(null)
          if (dragged && canDrop) void library.move(dragged, target(dropAt(event)))
          library.setDragged(null)
        }}
        trailing={
          <>
            {doc.locked ? <LockNavIcon className="mr-1 shrink-0 text-muted-foreground" aria-label="Admins only" aria-hidden={false} role="img" /> : null}
            {showDate && !doc.isCalls ? <DocDate at={doc.callAt ?? doc.updatedAt} className="group-hover/tree:hidden" /> : null}
            <TreeDocMenu doc={doc} />
            {isLine ? null : (
              <RowButton label="Add a page inside" onClick={() => void library.createPage(doc.place, doc._id)}>
                <PlusNavIcon />
              </RowButton>
            )}
          </>
        }
      />
      {!open ? null : doc.isCalls ? (
        <div style={{ paddingLeft: (level + 1) * INDENT }}>
          <RecentCalls docId={doc._id} />
        </div>
      ) : (
        <Branch place={doc.place} parentId={doc._id} level={level + 1} where={where} showDate={showDate} />
      )}
    </li>
  )
}

/** Whether the open page is under this one. The page asks for the same, so nothing more is read. */
function useIsAround(docId: Id<"docs"> | null): boolean {
  const { currentDocId } = useLibrary()
  // The last answer stays until the next page is here, so the row does not blink on the way.
  const page = useLastDefined(useQuery(api.docs.pages.get, docId && currentDocId ? { docId: currentDocId } : "skip"))
  return !!docId && !!currentDocId && (page?.above.some(({ _id }) => _id === docId) ?? false)
}

function TreeDocMenu({ doc }: { doc: DocRow }) {
  const favorites = useQuery(api.docs.pages.favorites, {})
  return (
    <DocMenu doc={doc} favorite={favorites?.some((d) => d._id === doc._id) ?? false}>
      <Button variant="quiet" size="icon-xs" className="reveal shrink-0 group-hover/tree:opacity-100" aria-label={`Menu of ${docLabel(doc)}`}>
        <MoreNavIcon />
      </Button>
    </DocMenu>
  )
}

export function DocDate({ at, className }: { at: number; className?: string }) {
  return <time className={cn("shrink-0 pr-1 text-xs text-muted-foreground tabular-nums", className)}>{shortDate(at)}</time>
}

/** The pages right inside a place or a page, each with its own branch. */
export function Branch({
  place,
  parentId,
  level = 0,
  where,
  showDate,
  empty,
}: {
  place: PlaceInput
  parentId?: Id<"docs">
  level?: number
  where: Omit<DocWhere, "above">
  showDate?: boolean
  empty?: ReactNode
}) {
  const { rows: all, more, showMore } = useChildren(place, parentId)
  // Playbooks have a row of their own.
  const rows = all?.filter((doc) => !doc.isPlaybooks)
  if (!rows) return <Skeleton className="mx-2 my-1.5 h-4 w-2/3" />
  if (rows.length === 0) return empty ?? null
  return (
    <ul>
      {rows.map((doc) => (
        <DocNode key={doc._id} doc={doc} level={level} where={where} showDate={showDate} />
      ))}
      {more ? (
        <li style={{ paddingLeft: level * INDENT + 24 }}>
          <Button variant="quiet" size="sm" onClick={showMore}>
            Show more
          </Button>
        </li>
      ) : null}
    </ul>
  )
}

/** The end of a place, or of a page in it, takes a dragged page. */
function useRootDrop(where: Omit<DocWhere, "above">, name: string, parentDocId?: Id<"docs">) {
  const library = useLibrary()
  const [over, setOver] = useState(false)
  return {
    drop: over ? ("in" as const) : null,
    onDragOver: (event: DragEvent) => {
      if (!library.dragged) return
      event.preventDefault()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setOver(false)
      if (library.dragged) void library.move(library.dragged, { place: where.place, parentDocId, name, readers: readersText(where) })
      library.setDragged(null)
    },
  }
}

function Section({ title, where, addLabel, children }: { title: string; where?: Omit<DocWhere, "above">; addLabel?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-4">
      {where && addLabel ? (
        <RootHeader title={title} where={where} addLabel={addLabel} />
      ) : (
        <h2 className="flex h-7 items-center pl-2 text-xs text-muted-foreground">{title}</h2>
      )}
      {children}
    </section>
  )
}

function RootHeader({ title, where, addLabel }: { title: string; where: Omit<DocWhere, "above">; addLabel: string }) {
  const library = useLibrary()
  const { drop, ...zone } = useRootDrop(where, title)
  return (
    <div {...zone} className={cn("group/tree flex h-7 items-center rounded-md pr-1 pl-2 text-xs text-muted-foreground", drop && "bg-primary/10")}>
      <h2 className="flex-1">
        <Link href={placeHref(where.place)} className="focus-ring rounded-xs hover:text-foreground">
          {title}
        </Link>
      </h2>
      <RowButton label={addLabel} onClick={() => void library.createPage(where.place)}>
        <PlusNavIcon />
      </RowButton>
    </div>
  )
}

type Client = FunctionReturnType<typeof api.docs.pages.places>[number]

function PlaceNode({ where, level, icon, children }: { where: Omit<DocWhere, "above">; level: number; icon: ReactNode; children?: ReactNode }) {
  const library = useLibrary()
  const pathname = usePathname()
  const key = placeKey(where.place)
  const name = (where.project ?? where.client)!.name
  const open = library.isOpen(key)
  const { drop, ...zone } = useRootDrop(where, name)
  return (
    <li>
      <TreeRow
        {...zone}
        drop={drop}
        level={level}
        href={placeHref(where.place)}
        label={name}
        icon={icon}
        open={open}
        onToggle={() => library.toggle(key)}
        current={pathname === placeHref(where.place)}
        trailing={
          <RowButton label={`Add a page to ${name}`} onClick={() => void library.createPage(where.place)}>
            <PlusNavIcon />
          </RowButton>
        }
      />
      {open ? (
        <>
          <BriefRow place={where.place} level={level + 1} />
          {children}
          <Branch place={where.place} level={level + 1} where={where} />
        </>
      ) : null}
    </li>
  )
}

/** The brief, always first. It stays where it is, so it cannot be dragged. */
function BriefRow({ place, level }: { place: PlaceInput; level: number }) {
  const pathname = usePathname()
  const briefId = useQuery(api.docs.pages.brief, { place })
  if (!briefId) return null
  return <TreeRow level={level} href={docHref(briefId)} label="Brief" icon={<DocIcon />} current={pathname === docHref(briefId)} />
}

function ClientNode({ client }: { client: Client }) {
  return (
    <PlaceNode where={{ place: { kind: "client", clientId: client._id }, client, project: null }} level={0} icon={<ClientsNavIcon className="shrink-0 text-muted-foreground" />}>
      {client.projects.length > 0 ? (
        <ul>
          {client.projects.map((project) => (
            <PlaceNode
              key={project._id}
              where={{ place: { kind: "project", projectId: project._id }, client, project }}
              level={1}
              icon={<ProjectsNavIcon className="shrink-0 text-muted-foreground" />}
            />
          ))}
        </ul>
      ) : null}
    </PlaceNode>
  )
}

/** Playbooks, always first under Company, also before anybody opened them. */
function PlaybooksNode() {
  const library = useLibrary()
  const pathname = usePathname()
  const shelf = useQuery(api.playbooks.list, {})
  const { open: start, starting } = useStartPlaybooks()
  const { drop, ...zone } = useRootDrop(COMPANY, "Playbooks", shelf?.docId)
  const icon = <DocIcon playbooks />
  if (shelf === undefined) return <Skeleton className="mx-2 my-1.5 h-4 w-2/3" />
  if (shelf === null) return <TreeRow level={0} label="Playbooks" icon={icon} current={false} onOpen={() => !starting && start()} />
  const { docId, playbooks } = shelf
  const open = library.isOpen(docId) && playbooks.length > 0
  return (
    <>
      <TreeRow
        {...zone}
        drop={drop}
        level={0}
        href={docHref(docId)}
        label="Playbooks"
        icon={icon}
        open={open}
        onToggle={playbooks.length > 0 ? () => library.toggle(docId) : undefined}
        current={pathname === docHref(docId)}
        trailing={
          <RowButton label="New playbook" onClick={() => void library.createPage(COMPANY.place, docId)}>
            <PlusNavIcon />
          </RowButton>
        }
      />
      {open ? <Branch place={COMPANY.place} parentId={docId} level={1} where={COMPANY} /> : null}
    </>
  )
}

const COMPANY = { place: { kind: "company" }, client: null, project: null } as const
const PRIVATE = { place: { kind: "private" }, client: null, project: null } as const

function TopRow({ icon, label, ...props }: { icon: ReactNode; label: string } & ({ href: string; current: boolean } | { onClick: () => void })) {
  const row = "focus-ring flex h-9 w-full items-center gap-2 rounded-md px-2 text-ui hover:bg-muted md:h-8"
  const inner = (
    <>
      <span className="text-muted-foreground">{icon}</span>
      {label}
    </>
  )
  return "href" in props ? (
    <Link href={props.href} aria-current={props.current ? "page" : undefined} className={cn(row, props.current && "bg-accent font-medium hover:bg-accent")}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={props.onClick} className={row}>
      {inner}
    </button>
  )
}

/** The whole library (docs/prd-docs.md §3): Favorites, Company, Clients, Private. */
export function LibraryTree({ onSearch }: { onSearch: () => void }) {
  const library = useLibrary()
  const pathname = usePathname()
  const clients = useQuery(api.docs.pages.places, {})
  const favorites = useQuery(api.docs.pages.favorites, {})

  return (
    <nav aria-label="Library" className="px-2 pt-2 pb-10">
      <TopRow icon={<ClockNavIcon />} label="Recent" href="/docs" current={pathname === "/docs"} />
      <TopRow icon={<SearchNavIcon />} label="Search" onClick={onSearch} />
      <TopRow icon={<ComposeIcon />} label="New page" onClick={() => void library.createPage(PRIVATE.place)} />

      {favorites && favorites.length > 0 ? (
        <Section title="Favorites">
          <ul>
            {favorites.map((doc) => (
              <li key={doc._id}>
                <TreeRow
                  level={0}
                  href={docHref(doc._id)}
                  label={docLabel(doc)}
                  icon={<DocIcon source={doc.callSource} />}
                  current={false}
                  trailing={<TreeDocMenu doc={doc} />}
                />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Company" where={COMPANY} addLabel="New page for everyone">
        <PlaybooksNode />
        <Branch place={COMPANY.place} where={COMPANY} empty={<Hint>Pages for the whole team.</Hint>} />
      </Section>

      <Section title="Clients">
        {clients === undefined ? (
          <Skeleton className="mx-2 my-1.5 h-4 w-2/3" />
        ) : clients.length === 0 ? (
          <Hint>Your clients and projects show up here.</Hint>
        ) : (
          <ul>
            {clients.map((client) => (
              <ClientNode key={client._id} client={client} />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Private" where={PRIVATE} addLabel="New private page">
        <Branch place={PRIVATE.place} where={PRIVATE} empty={<Hint>Only you see pages here.</Hint>} />
      </Section>
    </nav>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-ui text-muted-foreground">{children}</p>
}
