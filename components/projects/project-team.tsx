"use client"

import { useState } from "react"
import { useQuery, useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { RowActionMenu } from "@/components/row-action-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Card, CardAction, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card"
import { UserAvatar } from "@/components/user-avatar"
import { EmptyState } from "@/components/empty-state"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { extractErrorMessage } from "@/lib/toast-helpers"
import type { DefaultAssignee } from "@/lib/hooks/use-default-assignees"

type ProjectTeamProps = {
  projectId: Id<"projects">
  teamMembers: Id<"users">[] | undefined
  defaultAssignees: DefaultAssignee[] | undefined
  isAdmin: boolean
}

export function ProjectTeam({ projectId, teamMembers = [], defaultAssignees = [], isAdmin }: ProjectTeamProps) {
  const orgMembers = useQuery(api.orgMembers.listOrgMembers, {})
  const updateProject = useMutation(api.projects.update)
  const [addOpen, setAddOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const teamMemberSet = new Set(teamMembers.map((id) => id.toString()))

  const resolvedMembers = orgMembers
    ?.filter((m) => teamMemberSet.has(m._id.toString()))
    ?? []

  const availableMembers = orgMembers
    ?.filter((m) => !teamMemberSet.has(m._id.toString()))
    ?? []

  async function handleAddMember(userId: Id<"users">) {
    setSaving(true)
    try {
      await updateProject({
        id: projectId,
        teamMembers: [...teamMembers, userId],
      })
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to add team member"))
    } finally {
      setSaving(false)
    }
  }

  async function handleRemoveMember(userId: Id<"users">) {
    setSaving(true)
    try {
      await updateProject({
        id: projectId,
        teamMembers: teamMembers.filter((id) => id !== userId),
        // Also remove from defaultAssignees to prevent drift
        defaultAssignees: defaultAssignees.filter((da) => da.userId !== userId),
      })
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to remove team member"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Project team</CardTitle>
            <CardDescription>
              Manage who works on this project.
            </CardDescription>
        {isAdmin && (
          <CardAction>
            <Popover open={addOpen} onOpenChange={setAddOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" disabled={saving}>
                  <PlusIcon data-icon="inline-start" />
                  Add member
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-0" align="end">
                <Command>
                  <CommandInput placeholder="Search members..." />
                  <CommandList>
                    <CommandEmpty>No available members.</CommandEmpty>
                    <CommandGroup>
                      {availableMembers.map((member) => (
                        <CommandItem
                          key={member._id}
                          value={member.name}
                          onSelect={() => {
                            void handleAddMember(member._id)
                            setAddOpen(false)
                          }}
                        >
                          <UserAvatar size="sm" name={member.name} imageUrl={member.imageUrl} />
                          <span className="truncate">{member.name}</span>
                          {member.email && (
                            <span className="ml-auto truncate text-xs text-muted-foreground">
                              {member.email}
                            </span>
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </CardAction>
        )}
      </CardHeader>

      <CardContent>
        {resolvedMembers.length === 0 ? (
          <EmptyState
            art="badges"
            size="sm"
            title="No team members"
            description="Add members to this project to manage assignments and time tracking."
          />
        ) : (
          <Table variant="list">
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {resolvedMembers.map((member) => (
                <TableRow key={member._id}>
                  <TableCell>
                    <span className="flex items-center gap-2.5 font-medium">
                      <UserAvatar size="sm" name={member.name} imageUrl={member.imageUrl} />
                      {member.name}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{member.role === "admin" ? "Admin" : "Member"}</TableCell>
                  <TableCell className="text-muted-foreground">{member.email}</TableCell>
                  <TableCell className="text-right">
                    {isAdmin ? (
                      <RowActionMenu>
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={saving}
                          onClick={() => void handleRemoveMember(member._id)}
                        >
                          <Trash2Icon />
                          Remove
                        </DropdownMenuItem>
                      </RowActionMenu>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
