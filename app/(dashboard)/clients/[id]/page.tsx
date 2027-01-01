"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { ClientFormModal } from "@/components/clients/client-form-modal"
import { ClientDetailHeader } from "@/components/clients/client-detail-header"
import { ClientDetailSkeleton } from "@/components/clients/client-detail-skeleton"
import { ClientProjectsSection } from "@/components/clients/client-projects-section"
import { ClientBillingDetails } from "@/components/clients/client-billing-details"
import { ContactList } from "@/components/clients/contact-list"
import { LibraryProvider } from "@/components/docs/library-provider"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { PlaceDocs } from "@/components/docs/place-docs"
import { ProjectPages } from "@/components/docs/project-pages"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"
import type { Id } from "@/convex/_generated/dataModel"

const NO_TASKS: string[] = []

export default function ClientDetailPage() {
  const params = useParams()
  const router = useRouter()
  const clientId = params.id as Id<"clients">

  const client = useQuery(api.clients.get, { id: clientId })
  const projects = useQuery(api.projects.list, {
    clientId,
    includeArchived: false,
  })
  const contacts = useQuery(api.clientContacts.list, { clientId })

  const [editOpen, setEditOpen] = useState(false)

  useBreadcrumbTitle(client?.name ?? null)

  if (client === undefined || contacts === undefined)
    return <ClientDetailSkeleton />
  if (client === null) {
    router.replace("/clients")
    return null
  }

  return (
    <div
      data-full-bleed
      className="flex min-w-0 flex-1 flex-col border-t border-border-subtle"
    >
      <ClientDetailHeader client={client} onEdit={() => setEditOpen(true)} />

      <LibraryProvider>
        <PlaceDocs
          where={{ place: { kind: "client", clientId }, client, project: null }}
          noBrief={{ title: `Nothing written about ${client.name} yet`, description: "Who decides, how they like to work, what never changes." }}
          more={<ProjectPages clientId={clientId} />}
          after={
            <>
              <ClientBillingDetails client={client} />
              {client.notes ? (
                <section className="flex flex-col gap-2.5">
                  <h2 className="text-sm font-semibold">Notes</h2>
                  <p className="text-ui leading-relaxed whitespace-pre-line text-muted-foreground">{client.notes}</p>
                </section>
              ) : null}
            </>
          }
        >
          <ClientProjectsSection projects={projects} />
          <ContactList clientId={clientId} contacts={contacts} />
        </PlaceDocs>
      </LibraryProvider>
      <TaskDetailDrawer taskIds={NO_TASKS} isAdmin />

      <ClientFormModal
        open={editOpen}
        onOpenChange={setEditOpen}
        client={client}
      />
    </div>
  )
}
