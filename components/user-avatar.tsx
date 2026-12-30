"use client"

import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar"
import { getInitials } from "@/lib/format"
import { uploadedImage } from "@/lib/uploaded-image"

/** How long a picture may take before the initials stand in for it. */
const PICTURE_WAIT_MS = 600

export function UserAvatar({
  name,
  imageUrl,
  size = "default",
  isAgent = false,
  className,
}: {
  name: string
  imageUrl?: string | null
  size?: "default" | "2xs" | "xs" | "sm" | "lg"
  /** An agent is a dark square with one letter. */
  isAgent?: boolean
  className?: string
}) {
  const picture = uploadedImage(imageUrl)
  return (
    <Avatar size={size} shape={isAgent ? "square" : "round"} className={className}>
      {picture && <AvatarImage src={picture} alt={name} />}
      <AvatarFallback delayMs={picture ? PICTURE_WAIT_MS : undefined}>
        {isAgent ? getInitials(name).charAt(0) : getInitials(name)}
      </AvatarFallback>
    </Avatar>
  )
}
