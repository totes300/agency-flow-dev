import { describe, expect, it } from "vitest";
import { mailParts, pictureNames, type MailPicture } from "../docs/mail/content";

type Node = { text?: string; marks?: { type: string; attrs?: { href?: string } }[]; content?: Node[] };

/** What the parts with words hold. */
const contents = (text: string) => mailParts(text).flatMap((part) => (part.type === "words" ? [part.content] : []));
const textsOf = (node: Node): Node[] => (node.content ? node.content.flatMap(textsOf) : [node]);
/** The links of an email, as [words, address]. */
const links = (text: string) =>
  contents(text).flatMap((content) => textsOf(JSON.parse(content) as Node)).flatMap(({ text: words, marks }) => (marks ?? []).filter(({ type }) => type === "link").map(({ attrs }) => [words, attrs?.href]));
const words = (text: string) => contents(text).flatMap((content) => textsOf(JSON.parse(content) as Node)).map((node) => node.text ?? "\n").join("");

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

describe("pictures in an email", () => {
  const TEXT = "Hi Adam,\n\nPlease change this:\n\n[image: image.png]\n\nand this:\n\n[image: image.png]\n\nNora [image: logo]\n\nOn Mon, Dec 1, 2025 at 9:00 AM Adam <adam@agency.test> wrote:\n> [image: old.png]";
  /** The parts in short: words, pictures and what is missing. */
  const shown = (pictures: MailPicture[], text = TEXT) =>
    mailParts(text, pictures).map((part) =>
      part.type === "words" ? `${part.quoted ? "> " : ""}${textsOf(JSON.parse(part.content) as Node).map((node) => node.text ?? " ").join(" ").trim()}` : part.type === "missing" ? `missing ${part.name}` : `${part.below ? "below" : "picture"} ${part.url}`,
    );

  it("stand where they stood, a missing one is named, and the others come under the words", () => {
    const got = shown([{ url: "u2", name: "b.png", inText: 2 }, { url: "u9", name: "menu.jpg" }]);
    expect(got.slice(0, 5)).toEqual(["Hi Adam, Please change this:", "missing image.png", "and this:", "picture u2", "Nora [image: logo]"]);
    expect(got[5]).toMatch(/^> On Mon.*old\.png/);
    expect(got[6]).toBe("below u9");
  });

  it("are counted in the email's own words only", () => {
    expect(pictureNames(TEXT)).toEqual(["image.png", "image.png", "logo"]);
    expect(pictureNames("See\n[cid:image001.png@01DB1234.ABC]")).toEqual(["image001.png"]);
    expect(pictureNames("No picture [1] here")).toEqual([]);
  });
});
