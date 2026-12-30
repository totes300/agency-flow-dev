// Settings, General: the timezone a workspace was set up with is shown, also
// when it is not one of the common ones.

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SettingsGeneral } from "../settings-general"

const settings = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
vi.mock("@/convex/_generated/api", () => ({ api: { orgSettings: { get: "get", update: "update" } } }))
vi.mock("convex/react", () => ({ useQuery: () => settings.current, useMutation: () => vi.fn() }))

afterEach(cleanup)

it.each(["Europe/Vienna", "Europe/Budapest"])("shows %s", (timezone) => {
  settings.current = { _id: "s1", defaultCurrency: "EUR", timezone, roundingMinutes: 15 }
  render(<SettingsGeneral />)
  expect(screen.getByRole("combobox", { name: "Timezone" }).textContent).toBe(timezone)
})
