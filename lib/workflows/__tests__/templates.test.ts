import { expect, it } from "vitest"
import { appLinksIn, structureProblem, unknownFields } from "@/convex/workflows/model"
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates"

it.each(WORKFLOW_TEMPLATES)("$name can be stored, and its texts use fields that exist", ({ make }) => {
  const { trigger, steps } = make([])
  expect(trigger).not.toBeNull()
  expect(structureProblem(steps)).toBeNull()
  for (const step of steps) {
    if (!("text" in step)) continue
    expect(unknownFields(step.text, steps, step)).toEqual([])
    if (step.type !== "email") continue
    expect(step.ask).toBe(true)
    expect(appLinksIn(step.subject + step.text)).toEqual([])
  }
})
