import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Workday",
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
