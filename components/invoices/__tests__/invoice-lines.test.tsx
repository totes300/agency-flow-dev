import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { WorkReport, type LineGroup } from "@/components/invoices/invoice-lines"

vi.mock("@/lib/hooks/use-invoice-line-actions", () => ({
  useInvoiceLineActions: () => ({ rename: vi.fn(), updateManual: vi.fn(), addManual: vi.fn(), removeManual: vi.fn() }),
}))

afterEach(cleanup)

const line = (id: string, minutes: number) =>
  ({ _id: id, description: `Task ${id}`, lineType: "time", quantity: Math.round((minutes / 60) * 100) / 100, quantityMinutes: minutes, unitPrice: 0, amount: 0 }) as unknown as LineGroup["lines"][number]

describe("WorkReport", () => {
  it("a group's time is the sum of its rows", () => {
    const groups: LineGroup[] = [
      { name: "Design", lines: [line("a", 20), line("b", 20), line("c", 20)] },
      { name: "Other", lines: [line("d", 30)] },
      { name: "Other", lines: [line("e", 45)] },
    ]
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    render(<WorkReport invoiceId={"inv" as never} groups={groups} readOnly />)
    expect(screen.getByText("Design").closest("tr")!.textContent).toBe("Design1h")
    // Two groups of one name are two rows, without a duplicate-key warning.
    expect(screen.getAllByText("Other")).toHaveLength(2)
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})
