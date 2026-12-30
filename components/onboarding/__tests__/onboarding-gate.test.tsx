// The gate around the app (docs/prd-onboarding.md, "The gate"): who sees the
// setup, "Almost there", the app or nothing yet, and what a switch, a hold and
// leaving do. Only a workspace seen finished before shows its shell before the answer.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Answer = { orgId: string; finished: boolean } | null | undefined
type Organization = { id: string; name: string } | null

const state = vi.hoisted(() => ({
  isLoaded: true,
  organization: null as Organization,
  role: "org:admin",
  user: null as { id: string; fullName: string | null } | null,
  isAuthenticated: true,
  answer: undefined as Answer,
}))
const push = vi.hoisted(() => vi.fn())
const mounted = vi.hoisted(() => vi.fn())
const asked = vi.hoisted(() => vi.fn())
/** The `onHold` each setup was given, by workspace: a save can answer after somebody left. */
const holds = vi.hoisted(() => new Map<string, (held: boolean) => void>())

vi.mock("@clerk/nextjs", () => ({
  useOrganization: () => ({
    isLoaded: state.isLoaded,
    organization: state.organization,
    membership: state.organization ? { role: state.role } : null,
  }),
  useUser: () => ({ user: state.user }),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: false }),
  useQuery: (_query: unknown, args: unknown) => {
    asked(args)
    return args === "skip" ? undefined : state.answer
  },
}))
vi.mock("@/convex/_generated/api", () => ({ api: { onboarding: { status: "status" } } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("@/components/onboarding/onboarding", async () => {
  const { useEffect } = await import("react")
  return {
    Onboarding: (props: {
      organization: { id: string; name: string }
      person: { id: string; name: string }
      onHold: (held: boolean) => void
      onLeave: (path: string) => void
    }) => {
      const { organization: { id }, onHold } = props
      useEffect(() => mounted(id), [id])
      useEffect(() => void holds.set(id, onHold), [id, onHold])
      return (
        <div>
          <p>Setup of {props.organization.name} by {props.person.name}</p>
          <button onClick={() => props.onHold(true)}>Save</button>
          <button onClick={() => props.onLeave("/projects/p1")}>Open the app</button>
        </div>
      )
    },
    AlmostThere: (props: { organization: { name: string } }) => <p>Almost there, {props.organization.name}</p>,
  }
})

const studio = { id: "org_studio", name: "Studio" }
const other = { id: "org_other", name: "Other" }

/** A fresh module each time: the gate remembers finished workspaces for as long as the page lives. */
async function show() {
  vi.resetModules()
  const { OnboardingGate, OnboardedPage } = await import("../onboarding-gate")
  const tree = () => (
    <OnboardingGate>
      <nav>Shell</nav>
      <OnboardedPage>
        <p>Page</p>
      </OnboardedPage>
    </OnboardingGate>
  )
  const view = render(tree())
  return {
    update: (next: Partial<typeof state>) => {
      Object.assign(state, next)
      view.rerender(tree())
    },
  }
}

const shell = () => screen.queryByText("Shell")
const page = () => screen.queryByText("Page")
const setup = () => screen.queryByText(/^Setup of/)
const isWaiting = () => screen.queryByRole("status", { name: "Loading" }) !== null

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  Object.assign(state, {
    isLoaded: true,
    organization: studio,
    role: "org:admin",
    user: { id: "user_ada", fullName: "Ada Byron" },
    isAuthenticated: true,
    answer: undefined,
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("before the answer", () => {
  it.each([
    ["Clerk is loading", { isLoaded: false }],
    ["the backend has no session yet", { isAuthenticated: false }],
    ["the status is on its way", {}],
    ["the backend does not know the person yet", { answer: null }],
    ["the answer is about the organization somebody just left", { answer: { orgId: other.id, finished: true } }],
  ])("shows neither the app nor the setup while %s", async (_name, now) => {
    Object.assign(state, now)
    await show()
    expect(isWaiting()).toBe(true)
    expect(shell()).toBeNull()
    expect(setup()).toBeNull()
  })

  it("asks nothing without a session or an organization", async () => {
    state.isAuthenticated = false
    const { update } = await show()
    expect(asked).toHaveBeenLastCalledWith("skip")
    update({ isAuthenticated: true, organization: null })
    expect(asked).toHaveBeenLastCalledWith("skip")
    update({ organization: studio })
    expect(asked).toHaveBeenLastCalledWith({})
  })
})

describe("a workspace that is not set up", () => {
  it("gives an admin the setup, and nothing of the app", async () => {
    state.answer = { orgId: studio.id, finished: false }
    await show()
    expect(await screen.findByText("Setup of Studio by Ada Byron")).toBeInTheDocument()
    expect(shell()).toBeNull()
  })

  it("lets a member wait, and in by itself when it is done", async () => {
    Object.assign(state, { role: "org:member", answer: { orgId: studio.id, finished: false } })
    const { update } = await show()
    expect(await screen.findByText("Almost there, Studio")).toBeInTheDocument()
    expect(shell()).toBeNull()
    update({ answer: { orgId: studio.id, finished: true } })
    expect(page()).toBeInTheDocument()
  })

  it("starts over for another one: no draft goes along", async () => {
    state.answer = { orgId: studio.id, finished: false }
    const { update } = await show()
    await screen.findByText(/^Setup of Studio/)
    update({ organization: other, answer: { orgId: studio.id, finished: false } })
    expect(setup()).toBeNull()
    update({ answer: { orgId: other.id, finished: false } })
    await screen.findByText(/^Setup of Other/)
    expect(mounted.mock.calls).toEqual([[studio.id], [other.id]])
  })
})

describe("a finished workspace", () => {
  it("drops the draft of this person, also when somebody else finished it", async () => {
    window.sessionStorage.setItem("onboarding:draft:org_studio:user_ada", "{}")
    window.sessionStorage.setItem("onboarding:draft:org_other:user_ada", "{}")
    const { update } = await show()
    update({ answer: { orgId: "org_studio", finished: false } })
    expect(window.sessionStorage.length).toBe(2)
    update({ answer: { orgId: "org_studio", finished: true } })
    expect(window.sessionStorage.key(0)).toBe("onboarding:draft:org_other:user_ada")
    expect(window.sessionStorage.length).toBe(1)
  })

  it("is the app", async () => {
    state.answer = { orgId: studio.id, finished: true }
    await show()
    expect(shell()).toBeInTheDocument()
    expect(page()).toBeInTheDocument()
  })

  it("shows the shell at once the next time, and the page when the backend is ready", async () => {
    state.answer = { orgId: studio.id, finished: true }
    await show()
    cleanup()
    Object.assign(state, { isAuthenticated: false, answer: undefined })
    const { update } = await show()
    expect(shell()).toBeInTheDocument()
    expect(page()).toBeNull()
    update({ isAuthenticated: true })
    expect(page()).toBeNull()
    update({ answer: { orgId: studio.id, finished: true } })
    expect(page()).toBeInTheDocument()
  })

  it("is remembered for that person only", async () => {
    state.answer = { orgId: studio.id, finished: true }
    await show()
    cleanup()
    Object.assign(state, { user: { id: "user_bob", fullName: "Bob" }, answer: undefined })
    await show()
    expect(shell()).toBeNull()
    expect(window.localStorage.getItem("onboarding:finished")).toBe(JSON.stringify(["user_ada:org_studio"]))
  })

  it("believes the backend over what it remembers, and survives a broken note", async () => {
    window.localStorage.setItem("onboarding:finished", JSON.stringify(["user_ada:org_studio"]))
    state.answer = { orgId: studio.id, finished: false }
    await show()
    expect(await screen.findByText(/^Setup of Studio/)).toBeInTheDocument()
    cleanup()
    window.localStorage.setItem("onboarding:finished", "{not json")
    state.answer = { orgId: studio.id, finished: true }
    await show()
    expect(page()).toBeInTheDocument()
  })

  it("keeps the shell when the session drops for a moment and storage is blocked", async () => {
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    state.answer = { orgId: studio.id, finished: true }
    const { update } = await show()
    update({ isAuthenticated: false })
    expect(shell()).toBeInTheDocument()
    expect(page()).toBeNull()
    blocked.mockRestore()
  })
})

describe("a personal account", () => {
  it("has the app without a setup, its page once there is a session", async () => {
    Object.assign(state, { organization: null, isAuthenticated: false })
    const { update } = await show()
    expect(shell()).toBeInTheDocument()
    expect(page()).toBeNull()
    update({ isAuthenticated: true })
    expect(page()).toBeInTheDocument()
  })
})

describe("the last screen of the setup", () => {
  async function save() {
    state.answer = { orgId: studio.id, finished: false }
    const view = await show()
    await screen.findByText(/^Setup of Studio/)
    fireEvent.click(screen.getByText("Save"))
    view.update({ answer: { orgId: studio.id, finished: true } })
    return view
  }

  it("stays although the workspace is finished, without starting over", async () => {
    await save()
    expect(setup()).toBeInTheDocument()
    expect(shell()).toBeNull()
    expect(mounted).toHaveBeenCalledOnce()
  })

  it("stays when a save of the workspace somebody left before is refused late", async () => {
    state.answer = { orgId: other.id, finished: false }
    state.organization = other
    const { update } = await show()
    await screen.findByText(/^Setup of Other/)
    const lateAnswer = holds.get(other.id)!
    update({ organization: studio, answer: { orgId: studio.id, finished: false } })
    await screen.findByText(/^Setup of Studio/)
    fireEvent.click(screen.getByText("Save"))
    update({ answer: { orgId: studio.id, finished: true } })
    act(() => lateAnswer(false))
    expect(setup()).toBeInTheDocument()
    expect(shell()).toBeNull()
  })

  it("goes to the page it names when it is left", async () => {
    await save()
    await act(async () => fireEvent.click(screen.getByText("Open the app")))
    expect(push).toHaveBeenCalledExactlyOnceWith("/projects/p1")
    expect(setup()).toBeNull()
    expect(page()).toBeInTheDocument()
  })

  it("is over after a switch, also on the way back", async () => {
    const { update } = await save()
    update({ organization: other, answer: { orgId: other.id, finished: true } })
    expect(page()).toBeInTheDocument()
    update({ organization: studio, answer: { orgId: studio.id, finished: true } })
    expect(page()).toBeInTheDocument()
    expect(setup()).toBeNull()
  })
})
