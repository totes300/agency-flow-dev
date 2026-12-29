"use client"

import { Fragment } from "react"
import { AddButton, Line } from "@/components/workflows/flow/add-button"
import { useFlow } from "@/components/workflows/flow/flow-context"
import { StepCard } from "@/components/workflows/flow/step-card"
import { Tag } from "@/components/ui/tag"
import type { Step } from "@/convex/workflows/model"
import { isDeadEnd, stepsOfWay, type Way } from "@/lib/workflows/steps"
import { cn } from "@/lib/utils"

/** The steps of one way, from top to bottom, with a place to add one before each and at the end. */
export function FlowWay({ way }: { way: Way }) {
  const { steps, readOnly } = useFlow()
  const own = stepsOfWay(steps, way)
  const isMain = way.parentId === null
  return (
    <>
      {own.map((step) => (
        <Fragment key={step.id}>
          {readOnly ? <Line className="h-8" /> : <AddButton slot={{ ...way, beforeId: step.id }} />}
          <StepCard step={step} />
          {step.type === "if" ? <Split step={step} /> : null}
        </Fragment>
      ))}
      {readOnly || isDeadEnd(steps, way) ? null : <AddButton slot={{ ...way, beforeId: null }} isEnd={isMain} />}
    </>
  )
}

/** The two ways of an “If”, side by side. A way that does not stop joins the other again. */
function Split({ step }: { step: Step }) {
  const { steps } = useFlow()
  return (
    <>
      <Line />
      {/* Equal columns, so the lines meet right under the card. */}
      <div className="grid grid-cols-2">
        {(["yes", "no"] as const).map((branch) => {
          const way: Way = { parentId: step.id, branch }
          const side = branch === "yes" ? "left-1/2 right-0" : "left-0 right-1/2"
          return (
            <div key={branch} role="group" aria-label={branch === "yes" ? "Yes" : "Otherwise"} className="relative flex flex-col items-center px-3">
              <span aria-hidden="true" className={cn("absolute top-0 h-px bg-connector", side)} />
              <Line />
              <Tag className="bg-muted">{branch === "yes" ? "Yes" : "Otherwise"}</Tag>
              <FlowWay way={way} />
              {isDeadEnd(steps, way) ? null : (
                <>
                  <Line className="min-h-3 flex-1" />
                  <span aria-hidden="true" className={cn("absolute bottom-0 h-px bg-connector", side)} />
                </>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
