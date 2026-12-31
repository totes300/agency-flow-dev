import type { Id } from "@/convex/_generated/dataModel"
import type { PlaceInput } from "@/convex/docs/pages"
import { isMail, mailSubject } from "@/lib/docs/mail"
import type { BreadcrumbParent } from "@/lib/hooks/use-breadcrumb-title"

/** A place in the library as one string: the key of its open state and the end of its address. */
export function placeKey(place: PlaceInput): string {
  if (place.kind === "client") return `client/${place.clientId}`
  if (place.kind === "project") return `project/${place.projectId}`
  return place.kind
}

export function placeFromKey(key: string): PlaceInput | null {
  const [kind, id] = key.split("/")
  if (kind === "company" || kind === "private") return { kind }
  if (kind === "client" && id) return { kind, clientId: id as Id<"clients"> }
  if (kind === "project" && id) return { kind, projectId: id as Id<"projects"> }
  return null
}

export const placeHref = (place: PlaceInput) => `/docs/in/${placeKey(place)}`
export const docHref = (docId: string) => `/docs/${docId}`
/** Opens the page at the thread of this comment. */
export const commentHref = (docId: string, commentId: string) => `${docHref(docId)}?comment=${commentId}`
/** Opens a thread at this email. */
export const emailHref = (docId: string, messageId: string) => `${docHref(docId)}?email=${messageId}`

export const samePlace = (a: PlaceInput, b: PlaceInput) => placeKey(a) === placeKey(b)

export const UNTITLED = "New page"

export function docLabel(doc: { kind?: "page" | "brief"; title: string; callSource?: string | null }): string {
  if (isMail(doc.callSource)) return mailSubject(doc.title)
  return doc.kind === "brief" ? "Brief" : doc.title || UNTITLED
}

export type DocWhere = {
  place: PlaceInput
  client: { _id: string; name: string } | null
  project: { _id: string; name: string } | null
  above: readonly { _id: string; title: string; isCalls: boolean }[]
}

/** "Fernhill Medical · Website redesign · Shoot day plan": where a page is, in one line. */
export function whereText({ place, client, project, above }: DocWhere): string {
  const root = place.kind === "company" ? ["Company"] : place.kind === "private" ? ["Private"] : [client?.name, project?.name]
  // Everybody knows a call is under "Calls and emails".
  return [...root, ...above.filter((d) => !d.isCalls).map((d) => d.title || UNTITLED)].filter(Boolean).join(" · ")
}

export function placeName({ place, client, project }: Omit<DocWhere, "above">): string {
  if (place.kind === "company") return "Company"
  if (place.kind === "private") return "Private"
  return (place.kind === "project" ? project?.name : client?.name) ?? "Client"
}

/** The breadcrumb of a page: Docs, or its client and project, then the pages above it. */
export function trailOf(where: DocWhere): BreadcrumbParent[] {
  const { place, client, project, above } = where
  const steps: BreadcrumbParent[] = []
  if (client) steps.push({ label: client.name, href: `/docs/in/client/${client._id}` })
  if (project) steps.push({ label: project.name, href: `/docs/in/project/${project._id}` })
  if (steps.length === 0) steps.push({ label: placeName(where), href: placeHref(place) })
  return [...steps, ...above.map((d) => ({ label: d.title || UNTITLED, href: docHref(d._id) }))]
}

/** Who reads a page at a place, for the folder page and the question before a move. */
export function readersText(where: Omit<DocWhere, "above">, adminsOnly = false): string {
  if (adminsOnly) return "Only admins can read"
  switch (where.place.kind) {
    case "company":
      return "Everyone in the company can read"
    case "private":
      return "Only you can read"
    case "project":
      return "The project team can read"
    case "client":
      return `The teams of ${placeName(where)} can read`
  }
}
