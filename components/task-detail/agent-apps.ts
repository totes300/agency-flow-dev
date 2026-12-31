"use client"

import { useSyncExternalStore } from "react"

/**
 * The apps a task can be opened in. Each link starts a new chat with the text
 * filled in; the person reads it and sends it there, so nothing starts by
 * itself (docs/prd-agent-coworkers.md).
 */
export const AGENT_APPS = [
  { id: "claude", name: "Claude", link: (text: string) => `claude://claude.ai/new?q=${short(text)}` },
  { id: "claude-code", name: "Claude Code", link: (text: string) => `claude://code/new?q=${short(text)}` },
  { id: "codex", name: "Codex", link: (text: string) => `codex://threads/new?prompt=${short(text)}` },
] as const

export type AgentApp = (typeof AGENT_APPS)[number]

/** Windows cuts such a link at about 2,000 characters, and a third of the encoded text would be spaces. */
const short = (text: string) => encodeURIComponent(text).replaceAll("%20", "+")

const STORAGE_KEY = "agent-apps"
/** Projects that are gone are never cleaned up one by one; the oldest drop out here. */
const MAX_REMEMBERED = 200

const listeners = new Set<() => void>()
/** For a browser without storage: the choice then holds for this visit. */
let latest = "{}"

function readStored(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "{}"
  } catch {
    return latest
  }
}

function parse(stored: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(stored)
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

/** The app last chosen for this project in this browser; Claude until somebody chooses. `place` is the project's id. */
export function useAgentApp(place: string): [AgentApp, (id: string) => void] {
  const stored = useSyncExternalStore(subscribe, readStored, () => "{}")
  const chosen = parse(stored)[place]
  const choose = (id: string) => {
    const others = Object.entries(parse(readStored())).filter(([key]) => key !== place)
    latest = JSON.stringify(Object.fromEntries([...others, [place, id]].slice(-MAX_REMEMBERED)))
    try {
      window.localStorage.setItem(STORAGE_KEY, latest)
    } catch {
      // Storage unavailable (private mode): kept for this visit.
    }
    for (const listener of listeners) listener()
  }
  return [AGENT_APPS.find((app) => app.id === chosen) ?? AGENT_APPS[0], choose]
}

const OPENS_WITHIN_MS = 2_500

/** Calls `onNothing` when no other app came to the front: a link to an app that is not installed fails without a word. */
export function watchForApp(onNothing: () => void): void {
  let left = false
  const leave = () => {
    left = true
  }
  window.addEventListener("blur", leave)
  document.addEventListener("visibilitychange", leave)
  setTimeout(() => {
    window.removeEventListener("blur", leave)
    document.removeEventListener("visibilitychange", leave)
    if (!left) onNothing()
  }, OPENS_WITHIN_MS)
}
