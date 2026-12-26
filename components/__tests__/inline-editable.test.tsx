import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { InlineEditable, InlineEditableNumber } from "@/components/inline-editable"

vi.mock("@/lib/toast-helpers", () => ({ toastError: vi.fn() }))

afterEach(cleanup)

function typeInto(label: string, text: string) {
  const input = screen.getByLabelText(label) as HTMLInputElement
  // Really focused, so the blur() that follows Enter and Escape fires.
  input.focus()
  fireEvent.change(input, { target: { value: text } })
  return input
}

describe("InlineEditableNumber", () => {
  it("saves a decimal comma on Enter", async () => {
    const onSave = vi.fn()
    render(<InlineEditableNumber value={10} onSave={onSave} ariaLabel="Price" />)
    const input = typeInto("Price", "12,50")
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(12.5))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it("Escape drops what was typed and saves nothing", async () => {
    const onSave = vi.fn()
    render(<InlineEditableNumber value={10} onSave={onSave} ariaLabel="Price" />)
    const input = typeInto("Price", "999")
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(input.value).toBe("10"))
    expect(onSave).not.toHaveBeenCalled()
  })

  it("can be edited again after Escape", async () => {
    const onSave = vi.fn()
    render(<InlineEditableNumber value={10} onSave={onSave} ariaLabel="Price" />)
    fireEvent.keyDown(typeInto("Price", "999"), { key: "Escape" })
    fireEvent.blur(typeInto("Price", "11"))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(11))
  })

  it("goes back to the stored amount when the save is refused", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("More than what is left"))
    render(<InlineEditableNumber value={10} onSave={onSave} ariaLabel="Price" />)
    const input = typeInto("Price", "5000")
    fireEvent.blur(input)
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(5000))
    await waitFor(() => expect(input.value).toBe("10"))
  })

  it("does not save what is not one number", async () => {
    const onSave = vi.fn()
    render(<InlineEditableNumber value={10} onSave={onSave} ariaLabel="Price" />)
    const input = typeInto("Price", "1.2.3")
    fireEvent.blur(input)
    await waitFor(() => expect(input.value).toBe("10"))
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe("InlineEditable", () => {
  it("Escape drops what was typed and saves nothing", async () => {
    const onSave = vi.fn()
    render(<InlineEditable value="Design" onSave={onSave} ariaLabel="Line" />)
    const input = typeInto("Line", "Something else")
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(input.value).toBe("Design"))
    expect(onSave).not.toHaveBeenCalled()
  })
})
