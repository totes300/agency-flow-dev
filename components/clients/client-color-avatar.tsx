import Image from "next/image"
import { cn } from "@/lib/utils"
import { tintStyle } from "@/lib/hues"

const PALETTE = ["blue", "purple", "green", "indigo", "pink", "red", "amber", "gray"] as const

function hashName(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash)
}

export function ClientColorAvatar({
  name,
  logoUrl,
  className,
}: {
  name: string
  logoUrl?: string | null
  className?: string
}) {
  if (logoUrl) {
    return (
      <div
        className={cn(
          "relative size-8 shrink-0 overflow-hidden rounded-lg bg-muted",
          className,
        )}
      >
        <Image src={logoUrl} alt="" fill className="object-contain" />
      </div>
    )
  }

  return (
    <div
      className={cn(
        "tint flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold",
        className,
      )}
      style={tintStyle(PALETTE[hashName(name) % PALETTE.length])}
    >
      {name.charAt(0).toUpperCase()}
    </div>
  )
}
