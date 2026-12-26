"use client"

import Link from "next/link"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocDate } from "@/components/docs/library-tree"
import { docHref, docLabel } from "@/lib/docs/places"

/** The pages last worked on in a client's projects. */
export function ProjectPages({ clientId }: { clientId: Id<"clients"> }) {
  const pages = useQuery(api.docs.pages.recentOfClient, { clientId })
  if (!pages || pages.length === 0) return null
  return (
    <ul>
      {pages.map((page) => (
        <li key={page._id}>
          <Link href={docHref(page._id)} className="focus-ring flex h-9 items-center gap-2 rounded-md pr-1 pl-6 text-ui hover:bg-muted md:h-8">
            <DocIcon source={page.callSource} />
            <span className="min-w-0 flex-1 truncate">{docLabel(page)}</span>
            <DocDate at={page.callAt ?? page.updatedAt} />
          </Link>
        </li>
      ))}
    </ul>
  )
}
