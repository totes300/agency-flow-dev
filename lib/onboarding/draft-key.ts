/** Where an unfinished setup is kept (`draft.ts`). Apart from it, so the gate can clear one without loading the form. */

/** One draft per person and organization: switching carries nothing over. */
export const draftKey = (organizationId: string, personId: string) => `onboarding:draft:${organizationId}:${personId}`

export function clearDraft(key: string): void {
  try {
    window.sessionStorage.removeItem(key)
  } catch {
    // Blocked storage has no draft.
  }
}
