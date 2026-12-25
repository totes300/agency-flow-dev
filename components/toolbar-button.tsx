"use client"

import { Button } from "@/components/ui/button"

export function ToolbarButton({
  active,
  onClick,
  children,
  ...props
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button
      type="button"
      onClick={onClick}
      variant="quiet"
      size="icon-sm"
      aria-pressed={active}
      {...props}
    >
      {children}
    </Button>
  )
}
