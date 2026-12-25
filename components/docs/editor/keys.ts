/** Shortcut labels: ⌘⇧O on a Mac, Ctrl+Shift+O elsewhere. */
const SYMBOLS: Record<string, string> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Up: "↑", Down: "↓", Enter: "↵" }

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

export function keyLabel(keys: string): string {
  const parts = keys.replace("Arrow", "").split("-")
  if (isMac()) return parts.map((part) => SYMBOLS[part] ?? part).join("")
  return parts.map((part) => (part === "Mod" ? "Ctrl" : part === "Up" || part === "Down" ? SYMBOLS[part] : part)).join("+")
}
