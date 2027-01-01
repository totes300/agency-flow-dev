"use client"

import type { ReactNode } from "react"
import { CopyNavIcon, LockNavIcon, StarNavIcon, TrashNavIcon } from "@/components/icons/nav-icons"
import { FolderInputIcon } from "lucide-react"
import { useLibrary, type DocRef } from "@/components/docs/library-provider"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { isMail } from "@/lib/docs/mail"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"

/** "…" of a page, the same in the tree and on the page itself. */
export function DocMenu({
  doc,
  favorite,
  adminsOnly,
  children,
  extra,
}: {
  doc: DocRef
  favorite: boolean
  /** Its own lock; leave it out where the row does not know. */
  adminsOnly?: boolean
  /** The button that opens it. */
  children: ReactNode
  /** Items only the open page has (history, copy as Markdown). */
  extra?: ReactNode
}) {
  const library = useLibrary()
  const isAdmin = useIsAdmin()
  const fixed = doc.kind === "brief" || doc.archived === true
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={() => void library.setFavorite(doc._id, !favorite)}>
          <StarNavIcon />
          {favorite ? "Remove from favorites" : "Add to favorites"}
        </DropdownMenuItem>
        {fixed ? null : (
          <DropdownMenuItem onSelect={() => library.askMove(doc)}>
            <FolderInputIcon />
            Move to…
          </DropdownMenuItem>
        )}
        {isMail(doc.callSource) || doc.isCalls || doc.archived ? null : (
          <DropdownMenuItem onSelect={() => void library.duplicate(doc)}>
            <CopyNavIcon />
            Duplicate
          </DropdownMenuItem>
        )}
        {isAdmin && !fixed && doc.place.kind !== "private" && adminsOnly !== undefined ? (
          <DropdownMenuItem onSelect={() => void library.setAdminsOnly(doc._id, !adminsOnly)}>
            <LockNavIcon />
            {adminsOnly ? "Open to the others again" : "Admins only"}
          </DropdownMenuItem>
        ) : null}
        {extra}
        {fixed ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void library.trash(doc)}>
              <TrashNavIcon />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
