/// <reference types="react/canary" />
import { ViewTransition, type ReactNode } from "react"

/**
 * The app's window: the preview beside the setup and, once it is left, the real
 * app. Both wear this, so the browser grows one into the other
 * (`.app-morph` in app/globals.css). React starts it only when the app is ready
 * to paint, skips it without browser support, and it never holds up the page.
 */
export function AppMorph({ children }: { children: ReactNode }) {
  // Next.js runs its own React, which has it. The installed one, used by the tests, does not yet.
  if (!ViewTransition) return children
  return (
    <ViewTransition name="app" share="app-morph" default="none">
      {children}
    </ViewTransition>
  )
}
