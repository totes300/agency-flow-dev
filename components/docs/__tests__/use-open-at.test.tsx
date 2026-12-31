import { useRef } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useOpenAt } from "@/components/docs/use-open-at"
import type { SearchTarget } from "@/components/search/search-provider"

let email: string | null = null
let target: SearchTarget | null = null
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(email ? { email } : {}) }))
vi.mock("@/components/search/search-provider", () => ({ useSearch: () => ({ target }) }))

const shown = vi.fn()
function Page({ emails = true }: { emails?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useOpenAt("d1", ref)
  return (
    <div ref={ref}>
      <div className="doc-text">
        <p>My oven notes</p>
      </div>
      {emails ? (
        <div data-outside>
          {["m1", "m2"].map((id) => (
            <article key={id} data-email={id}>
              <div className="doc-text">
                <p>Hello {id}</p>
                <p>The oven of {id}</p>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  )
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  Element.prototype.scrollIntoView = function (this: Element) {
    shown(this.textContent)
  }
  Element.prototype.animate = vi.fn() as never
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  shown.mockReset()
  email = null
  target = null
})
const at = (part: SearchTarget["part"]): SearchTarget => ({ docId: "d1", words: ["oven"], part, line: null, at: 1 })

it("shows the found sentence in the email the address names", () => {
  email = "m2"
  target = at("email")
  render(<Page />)
  expect(shown.mock.calls).toEqual([["The oven of m2"]])
})

it("waits for the email to be there", async () => {
  email = "m1"
  target = at("email")
  const { rerender } = render(<Page emails={false} />)
  expect(shown).not.toHaveBeenCalled()
  rerender(<Page />)
  await vi.waitFor(() => expect(shown.mock.calls).toEqual([["The oven of m1"]]))
})

it("shows the whole email when nobody searched, as from a link", () => {
  email = "m2"
  render(<Page />)
  expect(shown.mock.calls).toEqual([["Hello m2The oven of m2"]])
})

it("without an email shows the page's own sentence", () => {
  target = at("page")
  render(<Page />)
  expect(shown.mock.calls).toEqual([["My oven notes"]])
})
