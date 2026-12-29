import { expect, it } from "vitest"
import { appLinksIn, conditionFits, structureProblem, subjectKindOf, SUBJECTS, unknownFields } from "@/convex/workflows/model"
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates"

it.each(WORKFLOW_TEMPLATES)("$name can be stored, and its texts use fields that exist", ({ make }) => {
  const definition = make([])
  const { trigger, steps } = definition
  if (!trigger) throw new Error("no trigger")
  const kind = subjectKindOf(trigger)
  expect(trigger.scope.items.every((item) => conditionFits(kind, item))).toBe(true)
  expect(structureProblem(steps)).toBeNull()
  for (const step of steps) {
    if (step.type === "onlyIf") expect(step.conditions.items.every((item) => conditionFits(kind, item))).toBe(true)
    const to = "to" in step ? step.to : "assignee" in step ? step.assignee : null
    if (to?.kind === "assignees") expect(SUBJECTS[kind].people).not.toBeNull()
    for (const text of ["text" in step && step.text, "subject" in step && step.subject, "title" in step && step.title]) {
      if (text) expect(unknownFields(text, definition, step)).toEqual([])
    }
    if (step.type !== "email") continue
    expect(step.ask).toBe(true)
    expect(appLinksIn(step.subject + step.text)).toEqual([])
  }
})
