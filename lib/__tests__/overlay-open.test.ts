import { afterEach, describe, expect, it } from "vitest"
import { overlayOpen } from "@/lib/overlay-open"

afterEach(() => (document.body.innerHTML = ""))

describe("overlayOpen", () => {
  it.each([
    ['<div role="dialog" data-state="open"></div>', true],
    ['<div role="menu" data-state="open"></div>', true],
    // yet-another-react-lightbox: no data-state.
    ['<div class="yarl__root yarl__portal yarl__portal_open" role="dialog" aria-modal="true"></div>', true],
    // The task drawer, always mounted.
    ['<div role="dialog" aria-modal="true"></div>', false],
    ['<div role="dialog" data-state="closed"></div>', false],
    ["", false],
  ])("%s → %s", (html, open) => {
    document.body.innerHTML = html
    expect(overlayOpen()).toBe(open)
  })
})
