import Image from "next/image"
import { cn } from "@/lib/utils"
import { hueOfName, tintStyle } from "@/lib/hues"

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
      style={tintStyle(hueOfName(name))}
    >
      {name.charAt(0).toUpperCase()}
    </div>
  )
}
