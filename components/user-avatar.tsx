"use client"

import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar"
import { getInitials } from "@/lib/format"

export function UserAvatar({
  name,
  imageUrl,
  size = "default",
  isAgent = false,
  className,
}: {
  name: string
  imageUrl?: string | null
  size?: "default" | "xs" | "sm" | "lg"
  /** An agent is a dark square with one letter. */
  isAgent?: boolean
  className?: string
}) {
  return (
    <Avatar size={size} shape={isAgent ? "square" : "round"} className={className}>
      {imageUrl && <AvatarImage src={imageUrl} alt={name} />}
      <AvatarFallback>{isAgent ? getInitials(name).charAt(0) : getInitials(name)}</AvatarFallback>
    </Avatar>
  )
}
