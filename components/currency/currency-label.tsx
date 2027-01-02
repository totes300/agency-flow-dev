import { LockIcon } from "lucide-react"

import type { Currency } from "@/convex/lib/constants"
import { getCurrencySymbol } from "@/lib/format"
import { currencyName } from "@/lib/onboarding/currencies"
import { cn } from "@/lib/utils"

/** A currency as a coin with its sign, its code and its name. Lays itself out in the flex row around it. */
export function CurrencyLabel({ currency }: { currency: Currency }) {
  const sign = getCurrencySymbol(currency)
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground",
          sign.length > 2 ? "text-3xs tracking-tighter" : "text-2xs",
        )}
      >
        {sign}
      </span>{" "}
      <span className="min-w-8 font-medium">{currency}</span>{" "}
      <span className="min-w-0 truncate text-muted-foreground">{currencyName(currency)}</span>
    </>
  )
}

/** The currency of something that exists: shown, never changed. */
export function LockedCurrency({ currency }: { currency: Currency }) {
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2.5 px-2">
      <CurrencyLabel currency={currency} />
      <LockIcon role="img" aria-label="Can’t be changed" className="ml-auto size-3.5 shrink-0 text-subtle-foreground" />
    </div>
  )
}
