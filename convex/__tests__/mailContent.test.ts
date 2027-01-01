import { describe, expect, it } from "vitest";
import { mailParts } from "../docs/mail/content";

type Node = { text?: string; marks?: { type: string; attrs?: { href?: string } }[]; content?: Node[] };

const textsOf = (node: Node): Node[] => (node.content ? node.content.flatMap(textsOf) : [node]);
/** The links of an email, as [words, address]. */
const links = (text: string) =>
  mailParts(text).flatMap(({ content }) => textsOf(JSON.parse(content) as Node)).flatMap(({ text: words, marks }) => (marks ?? []).filter(({ type }) => type === "link").map(({ attrs }) => [words, attrs?.href]));
const words = (text: string) => mailParts(text).flatMap(({ content }) => textsOf(JSON.parse(content) as Node)).map((node) => node.text ?? "\n").join("");

describe("web addresses in an email", () => {
  it.each([
    ["See https://a.test/menu?day=1&x=a_b_c, please.", "https://a.test/menu?day=1&x=a_b_c"],
    ["(https://a.test/x)", "https://a.test/x"],
    ["<https://a.test/x>", "https://a.test/x"],
    ["https://a.test/wiki/Oven_(food)!", "https://a.test/wiki/Oven_(food)"],
    ["**https://a.test/x**", "https://a.test/x"],
    ["HTTP://A.test", "HTTP://A.test"],
  ])("%s is a link, without what ends the sentence", (text, address) => {
    expect(links(text)).toEqual([[address, address]]);
  });

  it("are links once, each of them, and the words stay as they were", () => {
    expect(links("bakery.test<http://bakery.test/> and [menu](https://a.test/m) and https://a.test/x<https://a.test/x>")).toEqual([
      ["bakery.test", "http://bakery.test/"],
      ["menu", "https://a.test/m"],
      ["https://a.test/x", "https://a.test/x"],
    ]);
    const text = "One https://a.test/1, two https://a.test/2. End";
    expect(links(text)).toHaveLength(2);
    expect(words(text)).toBe(text);
  });

  it("nothing else is one", () => {
    for (const text of ["javascript:alert(1)", "data:text/html,x", "https://", "http://...", "ftp://a.test", "`https://a.test/code`"]) expect(links(text)).toEqual([]);
  });

  it("take no longer than the email is long", () => {
    for (const piece of ["https://", "https://(", "https://a.test/!!!!!!!! ", "!", "https://a.test/(x"]) {
      const text = `https://a.test/${piece.repeat(Math.ceil(50_000 / piece.length))}a`;
      const started = performance.now();
      mailParts(text);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });
});
