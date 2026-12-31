import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { DocMenu } from "@/components/docs/doc-menu"

vi.mock("@/lib/hooks/use-is-admin", () => ({ useIsAdmin: () => false }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({}) }))

afterEach(cleanup)

describe("the menu of a page", () => {
  const open = (callSource: string | null, isCalls = false) => {
    render(
      <DocMenu doc={{ _id: "doc" as Id<"docs">, title: "The menu", place: { kind: "private" }, parentDocId: null, callSource, isCalls }} favorite={false}>
        <button type="button">Menu</button>
      </DocMenu>,
    )
    fireEvent.keyDown(screen.getByRole("button", { name: "Menu" }), { key: "Enter" })
    return screen.getAllByRole("menuitem").map((item) => item.textContent)
  }
  it("copies a page or a call, not a thread or the page they are all under", () => {
    expect(open("Granola")).toContain("Duplicate")
    cleanup()
    for (const items of [open("Email"), (cleanup(), open(null, true))]) {
      expect(items).toContain("Archive")
      expect(items).not.toContain("Duplicate")
    }
  })
})
