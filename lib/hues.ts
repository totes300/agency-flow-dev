import type { CSSProperties } from "react"
import { STATUS_COLOR_NAMES, type CategoryColor, type StatusColorName } from "@/convex/lib/constants"

/**
 * The colours people pick for statuses, labels and work categories. Statuses
 * and categories store different names for the same orange and brown, so this
 * is the one place that says which `--hue-*` token (app/globals.css) a stored
 * name means and what it is called on screen.
 */
export type HueName = StatusColorName | CategoryColor

const HUES: Record<HueName, { token: string; label: string }> = {
  gray: { token: "var(--hue-gray)", label: "Gray" },
  blue: { token: "var(--hue-blue)", label: "Blue" },
  amber: { token: "var(--hue-orange)", label: "Orange" },
  yellow: { token: "var(--hue-orange)", label: "Orange" },
  coral: { token: "var(--hue-brown)", label: "Brown" },
  purple: { token: "var(--hue-purple)", label: "Purple" },
  red: { token: "var(--hue-red)", label: "Red" },
  green: { token: "var(--hue-green)", label: "Green" },
  teal: { token: "var(--hue-teal)", label: "Teal" },
  pink: { token: "var(--hue-pink)", label: "Pink" },
  indigo: { token: "var(--hue-indigo)", label: "Indigo" },
}

function resolve(name: string | null | undefined) {
  return (name && Object.hasOwn(HUES, name) ? HUES[name as HueName] : null) ?? HUES.gray
}

/** The CSS colour of a stored colour name; unknown or missing names are gray. */
export function hueColor(name: string | null | undefined): string {
  return resolve(name).token
}

/** What a stored colour name is called in a picker. */
export function hueLabel(name: HueName): string {
  return HUES[name].label
}

/** Feeds a stored colour to the `tint` utility: `className="tint" style={tintStyle(color)}`. */
export function tintStyle(name: string | null | undefined): CSSProperties {
  return { "--tint": hueColor(name) } as CSSProperties
}

const NAME_HUES = ["blue", "purple", "green", "indigo", "pink", "red", "amber", "gray"] as const satisfies readonly HueName[]

/** The colour of somebody or something nobody picked one for: the same name always gets the same. */
export function hueOfName(name: string): HueName {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i)
    hash |= 0
  }
  return NAME_HUES[Math.abs(hash) % NAME_HUES.length]
}

/** Narrows a stored colour string to the status palette; unknown values are gray. */
export function toStatusColor(color: string): StatusColorName {
  return (STATUS_COLOR_NAMES as readonly string[]).includes(color) ? (color as StatusColorName) : "gray"
}
