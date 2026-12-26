"use client"

import { OrganizationProfile } from "@clerk/nextjs"

export function SettingsTeam() {
  return (
    <OrganizationProfile
      routing="hash"
      appearance={{
        elements: {
          rootBox: "w-full",
          cardBox: "w-full max-w-full rounded-xl border shadow-none",
        },
      }}
    />
  )
}
