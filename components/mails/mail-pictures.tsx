"use client"

import { cn } from "@/lib/utils"

/** A picture of an email, in its place in the words or as one of those under them. A click shows it large. */
export function MailPicture({ url, name, below, onOpen }: { url: string; name: string; below: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Open picture ${name}`}
      onClick={onOpen}
      className={cn(
        "block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-lg ring-1 ring-border outline-none hover:ring-input focus-visible:ring-3 focus-visible:ring-ring/50",
        !below && "my-2",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a file of the app's storage, of any size */}
      <img src={url} alt="" className={below ? "h-24 max-w-55 min-w-16 object-cover" : "max-h-90 max-w-full"} />
    </button>
  )
}

/** Where a picture stood that nobody saved. */
export function MissingPicture({ name }: { name: string }) {
  return <p className="my-2 text-muted-foreground">{name}, picture not saved</p>
}
