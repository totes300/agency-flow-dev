import { toast } from "sonner"

export function copyText(text: string): void {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("It could not be copied. Select the text and copy it."),
  )
}
