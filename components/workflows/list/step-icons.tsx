import { stepKind } from "@/components/workflows/steps/catalog"
import type { Step } from "@/convex/workflows/model"

const MAX = 5

/** What a workflow does, as the icons of its steps. */
export function StepIcons({ steps }: { steps: readonly Step[] }) {
  const more = steps.length - MAX
  return (
    <span className="flex items-center gap-2 text-muted-foreground">
      <span className="sr-only">{steps.map(({ type }) => stepKind(type).label).join(", ")}</span>
      {steps.slice(0, MAX).map(({ id, type }) => {
        const { icon: Icon } = stepKind(type)
        return <Icon key={id} aria-hidden="true" className="size-4" />
      })}
      {more > 0 ? (
        <span aria-hidden="true" className="text-xs">
          +{more}
        </span>
      ) : null}
    </span>
  )
}
