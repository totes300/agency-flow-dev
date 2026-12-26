import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/** `text-ui` and `text-line` are our own size tokens (app/globals.css); without this tailwind-merge
 *  takes it for a text colour and drops it next to `text-muted-foreground`. */
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["ui", "line"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
