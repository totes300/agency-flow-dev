// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { TiptapLightbox } from "@/components/tasks/tiptap-lightbox"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("downloads a picture as it was sent, under its own name", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const file = new Blob(["the file itself"], { type: "image/jpeg" })
  vi.stubGlobal("fetch", vi.fn(async () => ({ blob: async () => file })))
  const saved: { name: string; blob: unknown }[] = []
  let blob: unknown
  URL.createObjectURL = vi.fn((given) => ((blob = given), "blob:one"))
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob })
  })

  render(<TiptapLightbox open index={0} slides={[{ src: "https://files.test/api/storage/0a6d2848", name: "Team photo 4.jpg" }]} onClose={() => {}} />)
  fireEvent.click(await screen.findByRole("button", { name: "Download" }))
  await waitFor(() => expect(saved).toEqual([{ name: "Team photo 4.jpg", blob: file }]))
})
