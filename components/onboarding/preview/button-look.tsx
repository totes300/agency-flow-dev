import type { ReactNode } from "react"
import type { VariantProps } from "class-variance-authority"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** An outline `Button` that is only looked at: nothing in the preview can take focus. */
export function ButtonLook({
  children,
  ...look
}: { children: ReactNode } & Pick<VariantProps<typeof buttonVariants>, "size" | "shape">) {
  return <span className={cn(buttonVariants({ variant: "outline", ...look }))}>{children}</span>
}
