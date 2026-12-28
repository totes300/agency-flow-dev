/** The playbooks a workspace starts with, one per job of a website. Ordinary pages afterwards: people and agents rewrite them. */
export const STARTER_PLAYBOOKS: readonly { job: string; title: string; summary: string; markdown: string }[] = [
  {
    job: "wireframe",
    title: "Page wireframe",
    summary: "The layout of one page, before its copy and design.",
    markdown: ["- [ ] Every section of the sitemap is in the frame", "- [ ] Desktop and mobile frames", "- [ ] Approved internally"].join("\n"),
  },
  {
    job: "copy",
    title: "Page copy",
    summary: "The final text of one page.",
    markdown: ["- [ ] The headline says who it is for and what changes", "- [ ] Every section has its copy, no lorem ipsum", "- [ ] The client approved the text"].join("\n"),
  },
  {
    job: "design",
    title: "Page design",
    summary: "The visual design of one page, from its wireframe.",
    markdown: ["- [ ] Follows the approved wireframe", "- [ ] Uses the style guide only", "- [ ] Desktop and mobile frames", "- [ ] The client approved the design"].join("\n"),
  },
  {
    job: "web",
    title: "Webflow build",
    summary: "One designed page, built in Webflow.",
    markdown: [
      "- [ ] Built from style guide classes only",
      "- [ ] Works at 375, 768 and 1440 px",
      "- [ ] Images under 300 KB, with alt text",
      "- [ ] Title, meta description and one H1",
      "- [ ] Links point to real pages",
    ].join("\n"),
  },
];
