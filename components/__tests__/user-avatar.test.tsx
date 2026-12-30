import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { UserAvatar } from "@/components/user-avatar"

const PLACEHOLDER = `https://img.clerk.com/${btoa(JSON.stringify({ type: "default", initials: "OA" }))}`

afterEach(cleanup)

describe("UserAvatar", () => {
  it("shows the initials of a person without an uploaded picture", () => {
    render(<UserAvatar name="Oslop Adam" imageUrl={PLACEHOLDER} />)
    expect(screen.getByText("OA")).toBeTruthy()
  })

  it("shows one letter for an agent", () => {
    render(<UserAvatar name="Grok Bot" isAgent />)
    expect(screen.getByText("G")).toBeTruthy()
  })

  it("does not flash the initials while a real picture loads", () => {
    render(<UserAvatar name="Oslop Adam" imageUrl="https://example.com/a.png" />)
    expect(screen.queryByText("OA")).toBeNull()
  })
})
