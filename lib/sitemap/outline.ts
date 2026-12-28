/**
 * A sitemap as Markdown, the way agents read and write it: a heading is a page
 * and its level is how deep it is, the bullets under it are its sections. The
 * page's ref stands after its name as `{#ref}`, so a renamed page stays itself.
 */

export type OutlinePage = { ref: string | null; name: string; level: number; sections: string[] };

export class OutlineError extends Error {}

const HEADING = /^(#{1,6})\s+(.*?)(?:\s*\{#([^{}\s]*)\})?(?:\s+#+)?\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;

export function writeOutline(pages: readonly OutlinePage[]): string {
  return pages
    .map(({ ref, name, level, sections }) => [`${"#".repeat(level + 1)} ${name}${ref ? ` {#${ref}}` : ""}`, ...sections.map((s) => `- ${s}`)].join("\n"))
    .join("\n\n");
}

export function readOutline(markdown: string): OutlinePage[] {
  const pages: OutlinePage[] = [];
  for (const [i, line] of markdown.replace(/\r\n?/g, "\n").split("\n").entries()) {
    if (!line.trim()) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      const name = heading[2].trim();
      const level = heading[1].length - 1;
      if (!name) throw new OutlineError(`Line ${i + 1}: this page has no name.`);
      const above = pages.at(-1);
      if (!above && level > 0) throw new OutlineError(`Line ${i + 1}: start with the home page, "# Home".`);
      if (above && level === 0) throw new OutlineError(`Line ${i + 1}: only the home page is a "#" heading. Put "${name}" under it with "##".`);
      if (above && level > above.level + 1) throw new OutlineError(`Line ${i + 1}: "${name}" skips a level below "${above.name}".`);
      pages.push({ ref: heading[3] || null, name, level, sections: [] });
      continue;
    }
    const bullet = BULLET.exec(line);
    const page = pages.at(-1);
    if (!bullet || !page) {
      throw new OutlineError(`Line ${i + 1}: write a page as a heading ("## About") and its sections as bullets ("- Hero") under it, nothing else.`);
    }
    if (bullet[1].trim()) page.sections.push(bullet[1].trim());
  }
  if (pages.length === 0) throw new OutlineError('A sitemap needs at least its home page, "# Home".');
  return pages;
}
