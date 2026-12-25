/** "Copy for your own agent": what a person pastes into Claude or ChatGPT. The agent reads the rest over its connection. */
export const ownAgentPrompt = (identifier: string): string =>
  `Work on ${identifier} in Agency Flow: read the task, its comments and the project brief, do it and report your steps with update_run as you go. Then write back what you did and move it to Admin review.`
