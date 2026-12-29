import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { StepLog } from "@/components/workflows/runs/step-log"

afterEach(cleanup)

it("shows what was true as well as what was not", () => {
  render(<StepLog steps={[{ key: "start", label: "Starts it", status: "ended", summary: "", checks: [{ ok: true, text: "It is taken as paid" }, { ok: false, text: "The client is Arlo" }] }]} />)
  expect(screen.getAllByRole("listitem").slice(1).map((item) => item.textContent)).toEqual(["True: It is taken as paid", "Not true: The client is Arlo"])
})
