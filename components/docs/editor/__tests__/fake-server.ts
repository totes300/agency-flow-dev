import { ConvexError } from "convex/values"
import { getFunctionName, type FunctionReference } from "convex/server"
import type { ConvexReactClient } from "convex/react"
import { Step } from "@tiptap/pm/transform"
import type { Node as PMNode } from "@tiptap/pm/model"
import { docSchema, EMPTY_DOC } from "@/lib/docs/schema"

type AnyFunction = FunctionReference<"query" | "mutation">
type Args = { version?: number; clientId?: string | number; steps?: string[] }

/** The five functions of convex/docs/sync.ts for one page, in memory. Each `client()` has a connection of its own. */
export class FakeServer {
  doc: PMNode
  steps: { step: string; clientId: string }[] = []
  /** Set to refuse every write, or every read as well. */
  refuse: { message: string; reads?: boolean } | null = null
  /** The next writes fail the way a broken server does. */
  crashes = 0
  submits = 0
  private watchers = new Set<() => void>()

  constructor(content: unknown = EMPTY_DOC) {
    this.doc = docSchema().nodeFromJSON(content)
  }

  get version() {
    return this.steps.length + 1
  }
  get text() {
    return this.doc.textBetween(0, this.doc.content.size, "\n")
  }
  notify() {
    this.watchers.forEach((watcher) => watcher())
  }

  private call(fn: AnyFunction, args: Args): unknown {
    const name = getFunctionName(fn).split(":")[1]
    if (this.refuse && (this.refuse.reads || name === "submitSteps")) throw new ConvexError(this.refuse.message)
    switch (name) {
      case "getSnapshot":
        return { content: JSON.stringify(this.doc.toJSON()), version: this.version }
      case "latestVersion":
        return this.version
      case "getSteps":
        return this.after(args.version!)
      case "submitSnapshot":
        return null
      case "submitSteps": {
        this.submits += 1
        if (this.crashes > 0) {
          this.crashes -= 1
          throw new Error("[CONVEX M(docs/sync:submitSteps)] Server Error")
        }
        if (args.version! < this.version) return { status: "needs-rebase", ...this.after(args.version!) }
        for (const json of args.steps!) {
          const next = Step.fromJSON(docSchema(), JSON.parse(json)).apply(this.doc)
          if (!next.doc) throw new ConvexError("This change does not fit the page.")
          next.doc.check()
          this.doc = next.doc
          this.steps.push({ step: json, clientId: String(args.clientId) })
        }
        queueMicrotask(() => this.notify())
        return { status: "synced" }
      }
    }
    throw new Error(`Not a function of the page: ${name}`)
  }

  private after(version: number) {
    const steps = this.steps.slice(version - 1)
    return { steps: steps.map((s) => s.step), clientIds: steps.map((s) => s.clientId), version: this.version }
  }

  client() {
    let online = true
    const waiting: (() => void)[] = []
    const connected = () => (online ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve)))
    const run = async (fn: AnyFunction, args: Args) => {
      await connected()
      return this.call(fn, args)
    }
    const convex = {
      query: run,
      mutation: run,
      watchQuery: (fn: AnyFunction, args: Args) => {
        let held: { value?: unknown; error?: unknown } | null = null
        const read = () => {
          try {
            held = { value: this.call(fn, args) }
          } catch (error) {
            held = { error }
          }
        }
        read()
        return {
          onUpdate: (callback: () => void) => {
            const watcher = () => {
              if (!online) return
              read()
              callback()
            }
            this.watchers.add(watcher)
            return () => this.watchers.delete(watcher)
          },
          localQueryResult: () => {
            if (held?.error) throw held.error
            return held?.value
          },
        }
      },
    } as unknown as ConvexReactClient
    return {
      convex,
      disconnect: () => {
        online = false
      },
      connect: () => {
        online = true
        waiting.splice(0).forEach((resolve) => resolve())
        this.notify()
      },
    }
  }
}
