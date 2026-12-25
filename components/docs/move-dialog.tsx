"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { DocRef, MoveTarget } from "@/components/docs/library-provider"
import { ClientsNavIcon, DashboardNavIcon, DocumentNavIcon, LockNavIcon, ProjectsNavIcon } from "@/components/icons/nav-icons"
import { CommandDialog, Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { docLabel, placeKey, placeName, readersText, whereText, type DocWhere } from "@/lib/docs/places"

type Destination = MoveTarget & { key: string; hint: string; icon: typeof DocumentNavIcon }

/** "Move to…": every place and page the person can put this page in. */
export function MoveDialog({ doc, onClose, onPick }: { doc: DocRef; onClose: () => void; onPick: (target: MoveTarget) => void }) {
  const [query, setQuery] = useState("")
  const words = useDeferredValue(query)
  const places = useQuery(api.docs.pages.places, {})
  const pages = useQuery(api.docs.pages.find, { query: words, into: doc._id })

  const roots = useMemo(() => {
    const root = (where: Omit<DocWhere, "above">, hint: string, icon: Destination["icon"]): Destination => ({
      key: placeKey(where.place),
      place: where.place,
      name: placeName(where),
      readers: readersText(where),
      hint,
      icon,
    })
    const all: Destination[] = [
      root({ place: { kind: "company" }, client: null, project: null }, "Everyone", DashboardNavIcon),
      root({ place: { kind: "private" }, client: null, project: null }, "Only you", LockNavIcon),
    ]
    for (const client of places ?? []) {
      all.push(root({ place: { kind: "client", clientId: client._id }, client, project: null }, "Client", ClientsNavIcon))
      for (const project of client.projects) {
        all.push(root({ place: { kind: "project", projectId: project._id }, client, project }, client.name, ProjectsNavIcon))
      }
    }
    return all
  }, [places])

  const needle = words.trim().toLowerCase()
  const shownRoots = roots.filter((d) => `${d.name} ${d.hint}`.toLowerCase().includes(needle))
  const inPages: Destination[] = (pages ?? []).map((page) => ({
    key: page._id,
    place: page.place,
    parentDocId: page._id,
    name: docLabel(page),
    readers: readersText(page),
    hint: whereText(page),
    icon: DocumentNavIcon,
  }))

  const item = ({ key, icon: Icon, hint, ...target }: Destination) => (
    <CommandItem key={key} value={key} onSelect={() => onPick(target)}>
      <Icon />
      <span className="min-w-0 flex-1 truncate">{target.name}</span>
      <span className="max-w-1/2 shrink-0 truncate text-ui text-muted-foreground">{hint}</span>
    </CommandItem>
  )

  return (
    <CommandDialog open onOpenChange={(open) => !open && onClose()} title={`Move ${docLabel(doc)}`} description="Pick a client, a project or a page">
      <Command shouldFilter={false}>
        <CommandInput value={query} onValueChange={setQuery} placeholder={`Move ${docLabel(doc)} to…`} />
        <CommandList>
          {places && pages ? <CommandEmpty>Nothing found. Try a client, a project or a page name.</CommandEmpty> : null}
          {shownRoots.length > 0 ? <CommandGroup heading="Places">{shownRoots.map(item)}</CommandGroup> : null}
          {inPages.length > 0 ? <CommandGroup heading="Pages">{inPages.map(item)}</CommandGroup> : null}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
