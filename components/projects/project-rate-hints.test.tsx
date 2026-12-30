// What a project's rate fields show while it has no rate of its own: the one the
// backend would use (convex/lib/orgHelpers.ts, resolveRateSnapshot).

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { SettingsBudgetEstimates } from "./settings-budget-estimates"
import { SettingsRates } from "./settings-rates"

const data = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))

vi.mock("@/convex/_generated/api", () => {
  const names = (path: string): unknown => new Proxy({}, { get: (_t, key) => (path ? `${path}.${String(key)}` : names(String(key))) })
  return { api: names(""), internal: {} }
})
vi.mock("convex/react", () => ({ useQuery: (name: string) => data.current[name], useMutation: () => vi.fn() }))
vi.mock("@/lib/hooks/use-default-assignees", () => ({
  useDefaultAssignees: () => ({ assigneeForCategory: () => "", handleAssigneeChange: vi.fn() }),
}))

const projectId = "p1" as Id<"projects">

beforeEach(() => {
  data.current = {
    "orgSettings.get": { defaultRates: { currency: "EUR", billRate: 80, costRate: 45 } },
    "workCategories.list": [
      { _id: "own", name: "Own rate" },
      { _id: "category", name: "Category rate" },
      { _id: "none", name: "No rate" },
    ],
    "projectRateOverrides.listForProject": [{ _id: "o1", workCategoryId: "own", billableRate: 120 }],
    "categoryRates.list": [{ workCategoryId: "category", currency: "EUR", defaultBillRate: 90 }],
    "projectCategoryEstimates.list": ["own", "category", "none"].map((id) => ({ _id: `e-${id}`, workCategoryId: id, estimatedMinutes: 60 })),
    "orgMembers.listOrgMembers": [],
  }
})
afterEach(cleanup)

const shown = (label: RegExp) => screen.getAllByLabelText<HTMLInputElement>(label).map((field) => field.value || field.placeholder)

it("falls back from the project to the category to the workspace", () => {
  render(<SettingsRates projectId={projectId} project={{ billingType: "t_and_m", currency: "EUR" }} />)
  expect(shown(/^Rate for/)).toEqual(["120", "90", "80"])
  cleanup()
  render(<SettingsBudgetEstimates projectId={projectId} project={{ currency: "EUR" }} />)
  expect(shown(/^Rate per hour/)).toEqual(["120", "90", "80"])
})

it("shows no rate where none would be used: another currency, or no default", () => {
  render(<SettingsRates projectId={projectId} project={{ billingType: "t_and_m", currency: "USD" }} />)
  expect(shown(/^Rate for/)).toEqual(["120", "—", "—"])
  cleanup()
  data.current["orgSettings.get"] = {}
  render(<SettingsBudgetEstimates projectId={projectId} project={{ currency: "EUR" }} />)
  expect(shown(/^Rate per hour/)).toEqual(["120", "90", "—"])
})
