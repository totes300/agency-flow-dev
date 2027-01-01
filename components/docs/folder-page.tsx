"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { PlaceInput } from "@/convex/docs/pages"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocListRow } from "@/components/docs/doc-list-row"
import { useChildren } from "@/components/docs/use-children"
import { useLibrary } from "@/components/docs/library-provider"
import { shortDate } from "@/lib/docs/dates"
import { MAIL_SOURCE } from "@/lib/docs/mail"
import { EmptyState } from "@/components/empty-state"
import { PlusNavIcon, ProjectsNavIcon } from "@/components/icons/nav-icons"
import { useStartPlaybooks } from "@/components/playbooks/use-start-playbooks"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useBreadcrumbTrail } from "@/lib/hooks/use-breadcrumb-title"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { docHref, docLabel, placeHref, placeName, readersText } from "@/lib/docs/places"
import { toastError } from "@/lib/toast-helpers"

/** A client, a project, Company or Private as a page: who reads it and what is in it. */
export function FolderPage({ place }: { place: PlaceInput }) {
  const library = useLibrary()
  const isAdmin = useIsAdmin()
  const inClients = place.kind === "client" || place.kind === "project"
  const clients = useQuery(api.docs.pages.places, inClients ? {} : "skip")
  const forAgents = useQuery(api.docs.pages.forAgents, place.kind === "company" && isAdmin ? {} : "skip")
  const startForAgents = useMutation(api.docs.pages.startForAgents)
  const playbooks = useQuery(api.playbooks.list, place.kind === "company" ? {} : "skip")
  const startPlaybooks = useStartPlaybooks()
  const router = useRouter()
  const addForAgents = async () => {
    try {
      router.push(docHref(await startForAgents({})))
    } catch (error) {
      toastError(error, "The page could not be created")
    }
  }
  const client =
    clients?.find((c) => (place.kind === "client" ? c._id === place.clientId : c.projects.some((p) => place.kind === "project" && p._id === place.projectId))) ?? null
  const project = (place.kind === "project" ? client?.projects.find((p) => p._id === place.projectId) : null) ?? null
  const missing = inClients && clients !== undefined && !client
  const where = { place, client, project }
  const ready = !inClients || client !== null
  // Only for a place that is there: the address may hold any id.
  const briefId = useQuery(api.docs.pages.brief, inClients && ready ? { place } : "skip")
  const { rows: docs, more, showMore } = useChildren(ready ? place : null)

  useBreadcrumbTrail(project && client ? [{ label: client.name, href: `/docs/in/client/${client._id}` }] : [{ label: "Docs", href: "/docs" }], ready ? placeName(where) : null)

  if (missing) return <EmptyState className="h-full" art="tornPage" title="This place is not here" description="It was deleted or archived, or you are not on this project's team." />

  const projects = place.kind === "client" ? (client?.projects ?? []) : []
  const empty = docs?.length === 0 && projects.length === 0 && !briefId
  const starters = (
    <>
      {playbooks === null ? (
        <Button variant="quiet" size="sm" className={empty ? undefined : "mt-3 self-start"} disabled={startPlaybooks.starting} onClick={startPlaybooks.open}>
          <DocIcon playbooks />
          Playbooks: how we do the jobs that repeat
        </Button>
      ) : null}
      {place.kind === "company" && isAdmin && forAgents === null ? (
        <Button variant="quiet" size="sm" className={empty ? undefined : "mt-3 self-start"} onClick={() => void addForAgents()}>
          <PlusNavIcon />
          Add a page that tells agents how to work here
        </Button>
      ) : null}
    </>
  )
  const app = place.kind === "client" ? `/clients/${place.clientId}` : place.kind === "project" ? `/projects/${place.projectId}` : null
  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pt-6 pb-20 md:px-6 md:pt-12">
      {ready ? <h1 className="px-2 text-2xl font-semibold tracking-tight">{placeName(where)}</h1> : <Skeleton className="mx-2 h-8 w-56" />}
      <div className="mt-1.5 mb-5 flex flex-wrap items-center gap-1 px-2 text-ui text-muted-foreground">
        <span className="mr-1">{ready ? `${readersText(where)} this` : null}</span>
        {/* Client and project pages are for admins (lib/route-access.ts). */}
        {app && isAdmin ? (
          <Button asChild variant="quiet" size="sm">
            <Link href={app}>Open {place.kind}</Link>
          </Button>
        ) : null}
        <Button variant="quiet" size="sm" onClick={() => void library.createPage(place)}>
          <PlusNavIcon />
          New page
        </Button>
      </div>
      {briefId ? <DocListRow href={docHref(briefId)} icon={<DocIcon />} name="Brief" /> : null}
      {projects.map((p) => (
        <DocListRow
          key={p._id}
          href={placeHref({ kind: "project", projectId: p._id })}
          icon={<ProjectsNavIcon className="shrink-0 text-muted-foreground" />}
          name={p.name}
          detail={p.code}
          date=" "
        />
      ))}
      {/* Empty only once the brief has answered too. */}
      {docs === undefined || (empty && inClients && briefId === undefined) ? (
        <Skeleton className="mx-2 h-8" />
      ) : empty ? (
        <EmptyState art="pages" title="Nothing here yet" description="Start with New page." action={starters} />
      ) : (
        docs.map((doc) => (
          <DocListRow
            key={doc._id}
            href={docHref(doc._id)}
            icon={<DocIcon source={doc.isCalls ? MAIL_SOURCE : doc.callSource} playbooks={doc.isPlaybooks} />}
            name={docLabel(doc)}
            // When the page for them was made, and by whom, says nothing of the calls and emails.
            detail={doc.isCalls ? undefined : (doc.updatedBy.via ?? doc.updatedBy.name)}
            date={doc.isCalls ? undefined : shortDate(doc.callAt ?? doc.updatedAt)}
          />
        ))
      )}
      {empty ? null : starters}
      {more ? (
        <Button variant="quiet" size="sm" className="mt-1 self-start" onClick={showMore}>
          Show more
        </Button>
      ) : null}
    </div>
  )
}
