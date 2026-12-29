"use client"

import { FoldSwap } from "@/components/onboarding/fold"
import {
  AddButton,
  FieldPair,
  PrimaryButton,
  SkipButton,
  StepActions,
  StepBody,
  StepHeading,
  StepHelp,
  TextButton,
} from "@/components/onboarding/step-layout"
import { useFoldFocus } from "@/components/onboarding/use-fold-focus"
import type { Setup } from "@/components/onboarding/use-onboarding"
import { FloatingField } from "@/components/ui/floating-field"
import { removeContact } from "@/lib/onboarding/form"

export function StepProject({ setup }: { setup: Setup }) {
  const { fields, phase, saving, waiting, saveError, goBack, skip, changeCurrency } = setup
  const { form, field } = fields

  return (
    <>
      <StepHeading step={3} title="Add your first project">
        Pick one you are working on now.
      </StepHeading>
      <StepBody>
        <div>
          <FloatingField {...field("clientName")} label="Client" placeholder="Northwind" autoComplete="off" maxLength={200} />
          <StepHelp className="px-0.5 pt-1.5">
            {`Invoiced in ${form.currency}, which stays fixed for this client. `}
            {/* Saved with the workspace, it is no longer a question of this setup. */}
            {phase === "setup" ? (
              <TextButton className="underline underline-offset-2 hover:underline" onClick={changeCurrency}>
                Change
              </TextButton>
            ) : null}
          </StepHelp>
          <div className="mt-1.5">
            <ContactFields fields={fields} />
          </div>
        </div>
        <div>
          <FieldPair className="grid-cols-[minmax(0,1fr)_112px]">
            <FloatingField {...field("projectName")} label="Project name" placeholder="New website" autoComplete="off" maxLength={100} />
            <FloatingField
              {...field("projectCode")}
              label="Code"
              placeholder="NORT"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={10}
              suggested={!form.codeEdited}
              className="font-mono text-sm"
            />
          </FieldPair>
          <StepHelp className="px-0.5 pt-1.5">{`The code starts every task number, like ${form.projectCode || "NORT"}-1.`}</StepHelp>
        </div>
        <StepActions onBack={goBack} error={saveError} waiting={waiting}>
          <PrimaryButton>Continue</PrimaryButton>
        </StepActions>
        <SkipButton busy={saving === "skip"} onClick={skip} />
      </StepBody>
    </>
  )
}

function ContactFields({ fields: { form, field, edit } }: { fields: Setup["fields"] }) {
  const { ref, open, close } = useFoldFocus()
  return (
    <div ref={ref}>
      <FoldSwap
        open={form.showContact}
        closed={
          <AddButton onClick={() => open(() => edit((current) => ({ ...current, showContact: true })))}>Add a contact</AddButton>
        }
      >
        <FieldPair>
          <FloatingField {...field("contactName")} label="Contact name" placeholder="Emma Clark" autoComplete="off" maxLength={200} />
          <FloatingField
            {...field("contactEmail")}
            label="E-mail"
            placeholder="emma@northwind.com"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
          />
        </FieldPair>
        <div className="mt-2 flex justify-end px-0.5">
          <TextButton onClick={() => close(() => edit(removeContact, ["contactName", "contactEmail"]))}>Remove contact</TextButton>
        </div>
      </FoldSwap>
    </div>
  )
}
