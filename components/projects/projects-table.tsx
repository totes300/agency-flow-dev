"use client"

import Link from "next/link"
import { DirectoryTable } from "@/components/directory/directory-table"
import { useRouter } from "next/navigation"
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table"
import { BILLING_TYPE_LABELS } from "@/lib/billing/type-labels"
import { RowActionMenu } from "@/components/row-action-menu"
import { ArchivedBadge } from "@/components/archived-badge"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  FolderIcon,
  PencilIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  Trash2Icon,
} from "lucide-react"
import type { Doc } from "@/convex/_generated/dataModel"

type ProjectWithClient = Doc<"projects"> & {
  clientName: string
  currency: string
}

interface ProjectsTableProps {
  projects: ProjectWithClient[]
  onArchive: (project: ProjectWithClient) => void
  onRestore: (project: Doc<"projects">) => void
  onDelete: (project: Doc<"projects">) => void
}

export function ProjectsTable({
  projects,
  onArchive,
  onRestore,
  onDelete,
}: ProjectsTableProps) {
  const router = useRouter()

  return (
    <DirectoryTable aria-label="Projects">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[36%]">Project</TableHead>
          <TableHead className="w-24">Code</TableHead>
          <TableHead className="w-32">Type</TableHead>
          <TableHead className="w-[24%]">Client</TableHead>
          <TableHead>Currency</TableHead>
          <TableHead className="w-10" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((project) => (
          <TableRow
            key={project._id}
            className="cursor-pointer"
            onClick={() => router.push(`/projects/${project._id}`)}
          >
            <TableCell>
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                  <Link
                    href={`/projects/${project._id}`}
                    className="truncate text-sm font-medium text-foreground hover:underline focus-ring rounded-sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {project.name}
                  </Link>
                  {project.archivedAt && <ArchivedBadge />}
                </div>
              </div>
            </TableCell>
            <TableCell>
              {project.code}
            </TableCell>
            <TableCell>
              {BILLING_TYPE_LABELS[project.billingType]}
            </TableCell>
            <TableCell>
              <span className="block truncate">
                {project.clientName}
              </span>
            </TableCell>
            <TableCell>
              {project.currency}
            </TableCell>
            <TableCell>
              <RowActionMenu>
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() =>
                      router.push(`/projects/${project._id}?tab=settings`)
                    }
                  >
                    <PencilIcon />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {project.archivedAt ? (
                    <DropdownMenuItem onClick={() => onRestore(project)}>
                      <ArchiveRestoreIcon />
                      Restore
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => onArchive(project)}>
                      <ArchiveIcon />
                      Archive
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => onDelete(project)}
                  >
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </RowActionMenu>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </DirectoryTable>
  )
}
