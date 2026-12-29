import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SettingsConnections, type Connections } from "@/components/settings/connections/settings-connections"

const { server, call, toast } = vi.hoisted(() => ({
  server: { connections: undefined as unknown, asking: 0 },
  call: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock("convex/react", () => ({
  useQuery: () => server.connections,
  useAction: (reference: FunctionReference<"action">) => async (args: unknown) => call(getFunctionName(reference).split(":")[1], args),
}))
vi.mock("@/lib/hooks/use-optional-query", () => ({ useOptionalQuery: (_: unknown, args: unknown) => ({ data: args === "skip" ? undefined : server.asking, error: null }) }))
vi.mock("sonner", () => ({ toast }))

const base = { problem: null, connectedAt: Date.UTC(2026, 11, 1), connectedBy: "Ada" }
const email = { ...base, fromName: "Arlo", fromEmail: "hello@example.com", replyTo: null, keyMask: "re_…1234", isVerified: true }
const show = (connections: Partial<Connections>) => {
  server.connections = { canConnectSlack: true, slack: null, email: null, ...connections }
  render(<SettingsConnections />)
}
const card = (name: string) => within(screen.getByRole("article", { name }))

beforeEach(() => {
  server.asking = 0
  call.mockReset().mockResolvedValue({ ok: true })
  toast.error.mockReset()
})
afterEach(cleanup)

describe("SettingsConnections", () => {
  it("offers no Slack where the server has no app for it", () => {
    show({ canConnectSlack: false })
    expect(card("Slack").getByText(/not set up on this server/)).toBeTruthy()
    expect(card("Slack").queryByRole("button")).toBeNull()
  })

  it("shows what is wrong with a connection, and connects it again", () => {
    show({ slack: { ...base, teamName: "Arlo", problem: "Slack does not accept the app any more." } })
    expect(card("Slack").getByRole("alert").textContent).toContain("Slack does not accept the app any more.")
    expect(card("Slack").getByRole("button", { name: "Connect again" })).toBeTruthy()
    expect(card("Slack").queryByRole("button", { name: "Send a test to me" })).toBeNull()
  })

  it("keeps the key when only the sender changes", async () => {
    show({ email })
    fireEvent.click(card("Email").getByRole("button", { name: "Edit" }))
    expect(screen.getByLabelText<HTMLInputElement>("Resend API key").value).toBe("")
    fireEvent.change(screen.getByLabelText("Sender name"), { target: { value: "Arlo Studio" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(call).toHaveBeenCalledWith("saveEmail", { key: undefined, fromName: "Arlo Studio", fromEmail: "hello@example.com", replyTo: undefined })
  })

  it("wants a new key when the old one stopped working", () => {
    show({ email: { ...email, problem: "The saved key cannot be read." } })
    fireEvent.click(card("Email").getByRole("button", { name: "Connect again" }))
    expect(screen.getByLabelText<HTMLInputElement>("Resend API key").required).toBe(true)
    expect(screen.queryByText(/keep the key you have/)).toBeNull()
  })

  it("keeps the form open with the reason when Resend refuses the key", async () => {
    call.mockResolvedValue({ ok: false, error: "Resend does not accept this key." })
    show({ email })
    fireEvent.click(card("Email").getByRole("button", { name: "Edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect((await screen.findByRole("alert")).textContent).toBe("Resend does not accept this key.")
  })

  it.each([
    [false, /has not verified example.com yet/],
    [null, /cannot see whether example.com is verified/],
  ])("says what is known about the domain (%s)", (isVerified, words) => {
    show({ email: { ...email, isVerified } })
    expect(card("Email").getByText(words)).toBeTruthy()
  })

  it("asks before it disconnects", async () => {
    show({ email })
    fireEvent.click(card("Email").getByRole("button", { name: "Disconnect" }))
    expect(call).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Disconnect" }))
    await waitFor(() => expect(call).toHaveBeenCalledWith("disconnect", { kind: "email" }))
  })

  it("says how many emails wait for an OK before email is disconnected, not for Slack", () => {
    server.asking = 3
    show({ email, slack: { ...base, teamName: "Arlo" } })
    fireEvent.click(card("Email").getByRole("button", { name: "Disconnect" }))
    expect(screen.getByRole("alertdialog").textContent).toContain("3 emails wait for an OK, and cannot be sent until then.")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(card("Slack").getByRole("button", { name: "Disconnect" }))
    expect(screen.getByRole("alertdialog").textContent).not.toContain("wait for an OK")
  })
})
