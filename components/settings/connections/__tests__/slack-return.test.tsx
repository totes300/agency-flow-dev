import { StrictMode } from "react"
import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SlackReturn } from "@/components/settings/connections/slack-return"

const { finish, replace, auth, toast } = vi.hoisted(() => ({
  finish: vi.fn(),
  replace: vi.fn(),
  auth: { isAuthenticated: true },
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
const router = { replace }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("convex/react", () => ({ useAction: () => finish, useConvexAuth: () => auth }))
vi.mock("sonner", () => ({ toast }))

const arrive = (search: string) => {
  window.history.replaceState(null, "", `/settings/slack${search}`)
  return render(<SlackReturn />, { wrapper: StrictMode })
}
const isBack = () => waitFor(() => expect(replace).toHaveBeenCalledWith("/settings?tab=integrations"))

beforeEach(() => {
  auth.isAuthenticated = true
  finish.mockReset().mockResolvedValue({ ok: true })
  for (const mock of [replace, toast, toast.success, toast.error]) mock.mockReset()
})
afterEach(cleanup)

describe("SlackReturn", () => {
  it("uses the code once, takes it out of the address and goes back", async () => {
    arrive("?code=c1&state=s1")
    await isBack()
    expect(finish.mock.calls).toEqual([[{ code: "c1", state: "s1" }]])
    expect(window.location.search).toBe("")
    expect(toast.success).toHaveBeenCalledWith("Slack is connected")
  })

  it("waits for the session before it uses the code", async () => {
    auth.isAuthenticated = false
    const { rerender } = arrive("?code=c1&state=s1")
    expect(finish).not.toHaveBeenCalled()
    auth.isAuthenticated = true
    rerender(<SlackReturn />)
    await isBack()
    expect(finish).toHaveBeenCalledTimes(1)
  })

  it("says so when the admin cancelled or it failed", async () => {
    arrive("?error=access_denied&state=s1")
    await isBack()
    expect(finish).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith("Nothing was connected", expect.anything())
    cleanup()
    finish.mockResolvedValue({ ok: false, error: "This link has expired. Connect Slack again." })
    arrive("?code=c1&state=s1")
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Slack could not be connected", expect.objectContaining({ description: "This link has expired. Connect Slack again." })))
  })
})
