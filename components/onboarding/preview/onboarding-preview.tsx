"use client"

import { exampleInvoice, firstInvoice } from "@/lib/onboarding/preview-numbers"
import { previewCaption } from "@/lib/onboarding/preview-text"
import { AppMorph } from "@/components/onboarding/app-morph"
import type { OnboardingPreviewProps } from "@/components/onboarding/types"
import type { DocumentSize } from "@/components/onboarding/preview/document-table"
import { ExampleProject } from "@/components/onboarding/preview/example-project"
import { FIRST_INVOICE_NUMBER, Invoice } from "@/components/onboarding/preview/invoice"
import { FirstDay, NoProjects, OwnProjectReady, OwnProjectWithExamples } from "@/components/onboarding/preview/own-project"
import { useClientDay } from "@/components/onboarding/preview/use-client-day"
import { EditedFieldContext, type PreviewField } from "@/components/onboarding/preview/value"
import { AppWindow } from "@/components/onboarding/preview/window"
import "./preview.css"

/**
 * The right column of the onboarding: a real screen of the app per step, with
 * the words and numbers typed on the left (docs/prd-onboarding.md, Preview).
 * Decoration: hidden from assistive tech, never focusable. A narrow page has
 * no room for it and shows `OnboardingInvoice` instead.
 */
export function OnboardingPreview(props: OnboardingPreviewProps) {
  const today = useClientDay()
  const caption = previewCaption(props.screen, props.form)
  return (
    <aside
      aria-hidden="true"
      inert
      className="preview-stage relative m-2 ml-0 hidden min-w-0 overflow-hidden rounded-md bg-stage select-none min-[921px]:block"
    >
      {today ? (
        <div className="preview-frame">
          {caption ? <p className="preview-caption truncate text-xs leading-4.25">{caption}</p> : null}
          <EditedFieldContext value={props.field}>
            <AppMorph>
              <AppWindow
                companyName={props.form.companyName.trim()}
                viewerName={props.viewerName}
                isAdmin={props.screen !== "waiting"}
                {...placeOf(props)}
              >
                {/* Keyed by screen: a new one fades in, typing on it does not. */}
                <div
                  key={props.screen}
                  className="@container/page flex min-h-0 flex-1 animate-in flex-col overflow-hidden duration-200 ease-out fade-in motion-reduce:animate-none"
                >
                  <Page {...props} today={today} />
                </div>
              </AppWindow>
            </AppMorph>
          </EditedFieldContext>
        </div>
      ) : null}
    </aside>
  )
}

/** Under the questions of a narrow page: the invoice alone, on the screens that have one. */
export function OnboardingInvoice({ screen, form }: OnboardingPreviewProps) {
  const today = useClientDay()
  if (!today || !hasInvoice({ screen, form })) return null
  return (
    <div aria-hidden="true" inert className="mx-auto mb-7 w-full max-w-100 min-[921px]:hidden">
      <p className="preview-caption mb-3 text-ui leading-4.25 wrap-anywhere">{previewCaption(screen, form)}</p>
      <ScreenInvoice screen={screen} form={form} today={today} size="phone" />
    </div>
  )
}

type ScreenProps = Pick<OnboardingPreviewProps, "screen" | "form">

const hasInvoice = ({ screen, form }: ScreenProps) => screen === 1 || (screen === 4 && form.billingType !== "non_billable")

/** Where in the app the screen is. */
function placeOf({ screen, form, skipped }: OnboardingPreviewProps): { page: string; record?: string } {
  if (hasInvoice({ screen, form })) return { page: "Billing", record: FIRST_INVOICE_NUMBER }
  if (screen === "waiting") return { page: "My Tasks" }
  if (screen === 2) return { page: "Projects", record: "New website" }
  if (screen === "ready" && skipped) return { page: "Projects" }
  return { page: "Projects", record: form.projectName.trim() || "Your project" }
}

function Page({ today, ...props }: OnboardingPreviewProps & { today: string }) {
  const { screen, form, viewerName } = props
  if (hasInvoice(props)) {
    return (
      <div className="shrink-0 p-6">
        <ScreenInvoice screen={screen} form={form} today={today} size="window" />
      </div>
    )
  }
  switch (screen) {
    case 2:
      return <ExampleProject form={form} today={today} />
    case "waiting":
      return <FirstDay today={today} />
    case "ready":
      return props.skipped ? <NoProjects /> : <OwnProjectReady form={form} task={props.task} viewerName={viewerName} />
    default:
      return <OwnProjectWithExamples form={form} today={today} viewerName={viewerName} billingKnown={screen !== 3} />
  }
}

function ScreenInvoice({ screen, form, today, size }: ScreenProps & { today: string; size: DocumentSize }) {
  const shared = { companyName: form.companyName.trim(), currency: form.currency, today, size }
  if (screen === 1) {
    return (
      <Invoice
        {...shared}
        invoice={exampleInvoice(form.currency, today)}
        projectName="New website"
        clientName="Northwind"
        fields={{ total: "currency" }}
      />
    )
  }
  const invoice = firstInvoice(form, today)
  if (!invoice) return null
  return (
    <Invoice
      {...shared}
      invoice={invoice}
      projectName={form.projectName.trim()}
      clientName={form.clientName.trim()}
      fields={INVOICE_FIELDS[form.billingType]}
    />
  )
}

/** The fields of the billing step the invoice's numbers come from. */
const INVOICE_FIELDS: Record<OnboardingPreviewProps["form"]["billingType"], { rate?: PreviewField; amount?: PreviewField }> = {
  t_and_m: {},
  fixed: { amount: "price" },
  retainer: { rate: "overageRate" },
  non_billable: {},
}
