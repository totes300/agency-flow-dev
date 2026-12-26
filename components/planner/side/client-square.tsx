import { Dot } from "@/components/ui/dot"

/** A client's colour in the Planner. Square, so it is not read as a status or a category. */
export function ClientSquare({ color }: { color: string | null }) {
  return <Dot hue={color ?? "gray"} style={{ borderRadius: 3 }} />
}
