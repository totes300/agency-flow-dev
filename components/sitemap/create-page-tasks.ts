/**
 * Makes every missing page task, a batch a call. What was made stays when a
 * later call fails, so calling again goes on from there. Every call says who
 * does what: what the workspace remembers may change in between.
 */
export async function createAllPageTasks<Jobs>(
  create: (jobs: Jobs) => Promise<{ created: unknown[]; remaining: number }>,
  jobs: Jobs,
  onProgress: (made: number) => void,
  stopped: () => boolean = () => false,
): Promise<number> {
  let made = 0
  for (;;) {
    const { created, remaining } = await create(jobs)
    made += created.length
    onProgress(made)
    // Nothing made while some remain would ask for ever.
    if (remaining === 0 || created.length === 0 || stopped()) return made
  }
}
