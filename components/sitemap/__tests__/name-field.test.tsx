import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NameField } from "../name-field"

afterEach(cleanup)

function open(props: Partial<Parameters<typeof NameField>[0]> = {}) {
  const onSave = vi.fn()
  const onClose = vi.fn()
  render(<NameField label="Section name" onSave={onSave} onClose={onClose} {...props} />)
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Section name" })
  const type = (value: string) => fireEvent.change(input, { target: { value } })
  return { input, type, onSave, onClose }
}

describe("NameField", () => {
  it("saves on Enter once, also when the blur follows", () => {
    const { input, type, onSave, onClose } = open({ name: "Hero" })
    type("  Proof ")
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.blur(input)
    expect(onSave.mock.calls).toEqual([["Proof"]])
    expect(onClose.mock.calls).toEqual([[true]])
  })

  it("keeps an empty field for the next one", () => {
    const { input, type, onSave, onClose } = open({ another: true })
    type("Hero")
    fireEvent.keyDown(input, { key: "Enter" })
    expect(input.value).toBe("")
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onSave.mock.calls).toEqual([["Hero"]])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("saves when left", () => {
    const left = open()
    left.type("Hero")
    fireEvent.blur(left.input)
    expect(left.onSave).toHaveBeenCalledWith("Hero")
  })

  it("Escape saves nothing", () => {
    const { input, type, onSave, onClose } = open({ name: "Hero" })
    type("Other")
    fireEvent.keyDown(input, { key: "Escape" })
    fireEvent.blur(input)
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose.mock.calls).toEqual([[true]])
  })

  it("an empty or unchanged name saves nothing", () => {
    const { input, type, onSave } = open({ name: "Hero" })
    type("   ")
    fireEvent.blur(input)
    expect(onSave).not.toHaveBeenCalled()
  })
})
