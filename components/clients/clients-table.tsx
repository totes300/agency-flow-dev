"use client"

import Link from "next/link"
import { Fragment } from "react"
import { DirectoryTable } from "@/components/directory/directory-table"
import { useRouter } from "next/navigation"
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table"
import { ClientColorAvatar } from "@/components/clients/client-color-avatar"
import { GroupHeaderTableRow } from "@/components/task-view/group-header"
import { RowActionMenu } from "@/components/row-action-menu"
import { ArchivedBadge } from "@/components/archived-badge"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  PencilIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  Trash2Icon,
  ChevronDownIcon,
} from "lucide-react"
import type { Doc } from "@/convex/_generated/dataModel"

type ClientWithContacts = Doc<"clients"> & {
  primaryContact: { name: string; email: string } | null
  activeProjectCount: number
  logoUrl: string | null
}

interface ClientsTableProps {
  clients: ClientWithContacts[]
  groupedClients: Map<string, ClientWithContacts[]> | null
  sortBy: "name" | "projects"
  onSortToggle: () => void
  onEdit: (client: Doc<"clients">) => void
  onArchive: (client: ClientWithContacts) => void
  onRestore: (client: Doc<"clients">) => void
  onDelete: (client: Doc<"clients">) => void
}

export function ClientsTable({
  clients,
  groupedClients,
  sortBy,
  onSortToggle,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
}: ClientsTableProps) {
  const router = useRouter()

  function renderRow(client: ClientWithContacts) {
    return (
      <TableRow
        key={client._id}
        className="cursor-pointer"
        onClick={() => router.push(`/clients/${client._id}`)}
      >
        <TableCell>
          <div className="flex items-center gap-3">
            <ClientColorAvatar
              name={client.name}
              logoUrl={client.logoUrl}
              className="size-6 rounded-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link
                  href={`/clients/${client._id}`}
                  onClick={(event) => event.stopPropagation()}
                  className="truncate rounded-sm text-sm font-medium text-foreground hover:underline focus-ring"
                >
                  {client.name}
                </Link>
                {client.archivedAt ? <ArchivedBadge /> : null}
              </div>
            </div>
          </div>
        </TableCell>

        <TableCell>
          {client.primaryContact ? (
            <div className="min-w-0">
              <p className="truncate">{client.primaryContact.name}</p>
              <p className="truncate text-xs">
                {client.primaryContact.email}
              </p>
            </div>
          ) : null}
        </TableCell>

        <TableCell>
          {client.billingName ? (
            <div className="min-w-0">
              <p className="truncate">{client.billingName}</p>
              {client.billingCity || client.billingCountry ? (
                <p className="truncate text-xs">
                  {[client.billingCity, client.billingCountry]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              ) : null}
            </div>
          ) : null}
        </TableCell>

        <TableCell>
          <span className="tabular-nums">
            {client.activeProjectCount}
          </span>
        </TableCell>

        <TableCell>
          {client.currency}
        </TableCell>

        <TableCell>
          {client.notes ? (
            <p className="max-w-50 truncate">
              {client.notes}
            </p>
          ) : null}
        </TableCell>

        <TableCell>
          <RowActionMenu>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onEdit(client)}>
                <PencilIcon />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {client.archivedAt ? (
                <DropdownMenuItem onClick={() => onRestore(client)}>
                  <ArchiveRestoreIcon />
                  Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => onArchive(client)}>
                  <ArchiveIcon />
                  Archive
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onDelete(client)}
              >
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </RowActionMenu>
        </TableCell>
      </TableRow>
    )
  }

  return (
    <DirectoryTable aria-label="Clients" className="min-w-250">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[26%]">Client</TableHead>
          <TableHead className="w-[22%]">Primary contact</TableHead>
          <TableHead className="w-[20%]">Billing</TableHead>
          <TableHead
            className="w-28"
            aria-sort={sortBy === "projects" ? "descending" : "none"}
          >
            <button
              type="button"
              className="flex items-center gap-1 hover:text-foreground focus-ring"
              onClick={onSortToggle}
            >
              Projects
              {sortBy === "projects" && <ChevronDownIcon className="size-3" />}
            </button>
          </TableHead>
          <TableHead className="w-28">Currency</TableHead>
          <TableHead>Notes</TableHead>
          <TableHead className="w-10" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {groupedClients
          ? Array.from(groupedClients.entries()).map(([currency, group]) => (
              <Fragment key={currency}>
                <GroupHeaderTableRow label={currency} count={group.length} colSpan={7} />
                {group.map(renderRow)}
              </Fragment>
            ))
          : clients.map(renderRow)}
      </TableBody>
    </DirectoryTable>
  )
}
