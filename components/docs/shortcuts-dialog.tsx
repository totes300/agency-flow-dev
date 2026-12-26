"use client"

import { keyLabel } from "@/components/docs/editor/keys"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"

const SHORTCUTS: [label: string, keys: string[]][] = [
  ["Create task from the line or selection", ["Mod-Shift-O"]],
  ["Tick a checkbox", ["Mod-Enter"]],
  ["Checkbox", ["[] space"]],
  ["Person, date or page", ["@"]],
  ["Everything else", ["/"]],
  ["Make it a sub-item, or move it back", ["Tab", "Shift-Tab"]],
  ["Comment on the line or selection", ["Mod-Shift-M"]],
  ["Link, with text selected", ["Mod-K"]],
  ["Move the line up or down", ["Mod-Shift-ArrowUp", "Mod-Shift-ArrowDown"]],
  ["Duplicate the line", ["Mod-D"]],
  ["Search everything", ["Mod-K"]],
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <dl className="flex flex-col gap-2 text-ui">
          {SHORTCUTS.map(([label, keys]) => (
            <div key={label} className="flex items-center justify-between gap-4">
              <dt>{label}</dt>
              <dd className="flex gap-1">
                {keys.map((k) => (
                  <Kbd key={k}>{k.includes(" ") || k.length === 1 ? k : keyLabel(k)}</Kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
