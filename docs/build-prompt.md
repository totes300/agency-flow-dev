Te vagy a fő agent. Építsd meg az Agency Flow Docs, Agent munkatársak és Ajánlatok részét: bontsd feladatokra, add ki subagenteknek, ellenőrizd a munkájukat, és te felelsz azért, hogy az eredmény production ready legyen. Subagenteket használhatsz. Velem magyarul, röviden és egyszerűen beszélj.

Ez a prompt engedély az építésre. A tervekben szereplő „no app code until the owner says go” ezzel feloldva.

## Mappa és források
Repo: /Users/tothadam/claude_code_projects/agency-flow-dev (kiinduló ág: billing-redesign-v2)

Olvasd el, mielőtt bármit kiosztasz:
1. CLAUDE.md és AGENTS.md: kötelező szabályok
2. docs/prd-docs.md: Docs és ajánlatok. A 11. pont a sorrend, a 13. a döntéseim
3. docs/prd-agent-coworkers.md: agentek. Ha a kettő eltér az agentekről, ez az érvényes
4. docs/mockups/docs-v2.html és docs/mockups/agents-v1.html: jóváhagyott makettek, ezek adják a kinézetet és a viselkedést. A docs-v1.html elavult
5. docs/design-system.md, docs/architecture.md, docs/security/tenancy.md, docs/agent-recipes.md

A tervek és a makettek még nincsenek commitolva, ezért egy új worktree-ben nem lesznek ott. Másold át őket, és az legyen az első commit.

A fő mappában más munkájának nem commitolt módosításai vannak (components/task-detail/*, components/tasks/task-property-pickers.tsx, components/ui/textarea.tsx, lib/tiptap-utils.ts, docs/prd-subtasks.md, docs/mockups/subtask-composer-v1.html). Ne írd át, ne commitold és ne dobd el őket. Dolgozz külön worktree-ben, saját ágon. Ha ugyanezekhez a fájlokhoz kell nyúlnod, jelezd nekem, mert később össze kell fésülni.

## Eldöntött dolgok, ne nyisd újra
- Az appban nincs AI. Az agentek MCP-n keresztül dolgoznak.
- Grok Bot minden mostani jogát megtartja, a számlázást és az árakat is. Nincs szabály arra, mit írhat az árakról.
- A Stop csak jelzés a botnak, nem szerveroldali zár.
- Csak egyértelmű döntés írja át a briefet.
- A tervből semmi nem marad ki. A lépéseken belüli sorrenden változtathatsz.
- Nincs saját adatbázis-építő, és nincs Granola- vagy Gmail-kapcsolat az appban.

## Sorrend
0. Alapok
   a. Árszivárgás: a projects.list és a projects.get minden tagnak visszaadja a havi díjat, a fix árat és a túlóradíjat. Nézd meg ugyanezt a clients.* lekérdezésekben és a timeEntries costRate/billableRate mezőinél is. Szerveren javítsd, tesztekkel.
   b. Eldobható próba: két ember gépel, miközben egy agent is ír; elfér-e a három új MCP-eszköz (save_docs, save_deals, update_run) a 28 000 karakterben; felébred-e Grok Bot a mostani webhookra. Az utóbbihoz az éles appban kell tesztelni, ezért előbb kérdezz meg.
1. Docs, a prd-docs.md 11. pontjának a–d része szerint. Az e részhez (régi anyagok áthozása) külön kérj engedélyt.
2. Agent munkatársak, a Needs me szűrővel. Ha a webhookos ébresztés nem működik, ezt ne kezdd el, hanem mondd el a lehetőségeket.
3. Ajánlatok, külön körben.

A 0., 1., 2. és 3. lépés végén állj meg, mutasd meg, mi készült el, és várd meg az igenemet. Lépésen belül ne kérdezz olyat, amit a terv vagy a kód eldönt.

## Hogyan vezényelj
- Először írj egy docs/build-status.md fájlt: feladatok, függőségek, melyik fájlokhoz nyúlnak, mikor kész, hol tart. Tartsd frissen, hogy egy új chat is folytatni tudja.
- Olyan szeleteket adj ki, amelyek adatbázistól a felületig működnek és magukban ellenőrizhetők. Ne rétegenként bonts.
- Egy fájlt egyszerre csak egy agent írjon. A convex/schema.ts és a lib/mcp/registry.ts módosításait te fogd össze. Párhuzamosan csak egymástól független feladat fusson.
- Minden subagent kapja meg: a célt, a terv érintett pontját, a makett jelenetét, a fájlokat, a tiltásokat, és hogy mikor kész. Tőled tudja meg az AGENTS.md szabályait is.
- Ne hidd el a „kész” jelentést. Nézd meg a diffet, és futtasd le magad az ellenőrzést.
- Minden nagyobb szeletet nézzen át egy független reviewer agent, aki nem kapja meg a készítő véleményét, csak a tervet és a diffet. A valódi hibákat javíttasd ki, és nézesd át újra.

## Mikor production ready
Egy szelet akkor kész, ha mind igaz:
- Jogosultság a szerveren: szervezet és szerepkör a bejelentkezésből jön, soha nem a klienstől. Van teszt arra, hogy másik szervezet, sima tag, illetve nem a projekten dolgozó tag nem fér hozzá ahhoz, amit nem láthat. A kereső és az MCP is ugyanezt a szabályt követi.
- Nincs adatvesztés: egyszerre író ember és agent, régi verzióra érkező módosítás, dupla kérés, Undo és újraküldött webhook is le van tesztelve.
- A listák szervezetre szűrt indexet és lapozást használnak. Nincs korlátlan .collect() olyan táblán, amely nőni fog.
- A meglévő adatok és funkciók tovább működnek. A sémaváltozás visszafelé kompatibilis, vagy van hozzá migrációs terv.
- A felület a makettet követi, a meglévő közös komponensekből épül, és megvan az üres, a töltő és a hibaállapot. Működik billentyűzettel és 390 px szélességben is.
- Lefut: npx tsc --noEmit, npm run lint, npm test, npm run build. Új hiba nincs, a régieket külön jelezd.
- Böngészőben végigpróbáltad a makett hozzá tartozó jelenetét, konzolhiba nélkül, admin és sima tag szerepkörrel is.
- Titok nem kerül kódba, logba vagy commitba.

Ha valamit nem tudtál kipróbálni, írd le. Ne nevezd késznek.

## Amihez mindig az igenem kell
Push, PR, merge, éles deploy, bármilyen írás az éles appba, éles adat vagy migráció, új fizetős szolgáltatás, és ha el akarsz térni a tervtől vagy a makettől. Helyi commitot a saját ágadon magadtól is készíthetsz. PR előtt nálam külön chatben is lesz egy független átnézés, addig ne mergelj.

## Kezdés
Olvasd el a forrásokat, nézd meg a kód mostani állapotát, írd meg a docs/build-status.md fájlt, aztán legfeljebb tíz sorban mondd el a bontást és a legnagyobb kockázatot. Utána kérdezés nélkül kezdd el a 0/a lépést.
