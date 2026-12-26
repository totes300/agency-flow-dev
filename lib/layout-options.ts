import type { LayoutPreferences } from "@/convex/lib/layoutPreferences"

/** Every layout choice with its value filled in. */
export type Layout = Required<LayoutPreferences>
export type LayoutKey = keyof Layout

export const DEFAULT_LAYOUT: Layout = {
  taskProperties: "inline",
}

/** The stored choices over the defaults. */
export function resolveLayout(stored: LayoutPreferences | null | undefined): Layout {
  return { ...DEFAULT_LAYOUT, ...stored }
}

export type LayoutSetting<K extends LayoutKey> = {
  title: string
  description: string
  options: readonly { value: Layout[K]; label: string; description: string }[]
}

/** The choices as Settings → Layout and the task's "…" menu offer them. */
export const LAYOUT_SETTINGS: { readonly [K in LayoutKey]: LayoutSetting<K> } = {
  taskProperties: {
    title: "Task properties",
    description: "Where status, assignee, dates and the rest show in the task panel.",
    options: [
      { value: "inline", label: "Below the title", description: "One quiet line, more room for the description." },
      { value: "sidebar", label: "Side column", description: "Every property always in view on the right." },
    ],
  },
}
