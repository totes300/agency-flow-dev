"use client"

import { useOrganization, useOrganizationList } from "@clerk/nextjs"
import { TextButton } from "@/components/onboarding/step-layout"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * The way to somebody's other workspaces while this one is not set up: the
 * sidebar has it, and there is none here. Off while this one is being saved.
 */
export function SwitchWorkspace({ disabled }: { disabled: boolean }) {
  const { organization } = useOrganization()
  const { userMemberships, setActive } = useOrganizationList({ userMemberships: { infinite: true } })
  const others = userMemberships.data?.map((membership) => membership.organization).filter(({ id }) => id !== organization?.id)
  if (!others?.length) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <TextButton className="text-ui leading-5 pointer-coarse:-my-3 pointer-coarse:py-3">Switch workspace</TextButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="max-w-72">
        {others.map(({ id, name }) => (
          <DropdownMenuItem key={id} onSelect={() => void setActive?.({ organization: id })}>
            <span className="truncate">{name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
