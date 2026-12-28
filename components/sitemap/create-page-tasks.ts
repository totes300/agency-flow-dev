/**
 * Makes every missing page task, a batch a call. What was made stays when a
 * later call fails, so calling again goes on from there.
 */
export async function createAllPageTasks<Jobs>(
  create: (jobs: Jobs | undefined) => Promise<{ created: unknown[]; remaining: number }>,
  jobs: Jobs,
  onProgress: (made: number) => void,
): Promise<number> {
  let made = 0
  for (let first = true; ; first = false) {
    const { created, remaining } = await create(first ? jobs : undefined)
    made += created.length
    onProgress(made)
    // Nothing made while some remain would ask for ever.
    if (remaining === 0 || created.length === 0) return made
  }
}
