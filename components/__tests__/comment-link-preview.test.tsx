import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { CommentLinkPreview } from "@/components/comment-link-preview"

vi.mock("convex/react", () => ({ useQuery: () => ({}), useMutation: () => vi.fn(async () => {}) }))
afterEach(cleanup)

const link = (href: string) => ({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] })

it("previews other sites, not the app's own pages", () => {
  render(<CommentLinkPreview content={{ type: "doc", content: [link(`${window.location.origin}/tasks/ARLO-1`), link("https://example.com/a")] }} />)
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://example.com/a"])
})
