import { CLIENT_COLOR_NAMES, type ClientColorName } from "./constants";

/** The colour for a new client: the one the org's clients use least, ties in palette order. */
export function nextClientColor(clients: readonly { color?: ClientColorName }[]): ClientColorName {
  const uses = (color: ClientColorName) => clients.filter((client) => client.color === color).length;
  return CLIENT_COLOR_NAMES.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}
