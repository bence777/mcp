# Evolving CMS

Adminisztrációs platform külső AI-chatekhez. A CMS egy központi, több projektet kiszolgáló **remote MCP-szervert**, izolált adminmodulokat és közös, változtathatatlan modulregisztert biztosít. Nincs saját AI-chat, modellhívás, beszélgetéskezelés, tokenelszámolás vagy LLM API-kulcs.

A rendszer kizárólag az adminfelületet bővíti. Nincs oldalszerkesztő, publikus runtime, SEO-kezelés vagy publikus modul-CRUD. A korábbi Page/PageComponent táblák és üzleti rekordok megmaradnak, de az oldalkezelő API-k és felületek megszűntek. A régi weboldalmanifestek nem telepíthetők és nem futnak; új adminverzió szükséges. A példák új `2.0.0` forrást használnak, a tárolt `1.x` csomagokat nem írják felül.

## Fejlesztői indítás

Node.js 22, pnpm 12.23.0, PostgreSQL, Prisma 7.10.1 szükséges. A workspace Next.js Pages Routert, Chakra UI v3-at és Fastifyt használ.

```sh
cp .env.example .env
pnpm install
pnpm db:generate
pnpm db:migrate
```

A migráció hozzáadó: új identitás-, tagság-, OAuth-, draft-, jóváhagyási és idempotencia-táblákat hoz létre; meglévő adatot nem töröl. Készíts adatbázismentést telepítés előtt. A `pnpm dev` szintén alkalmazza a verziózott migrációkat, és szükség esetén elindítja a helyi Docker PostgreSQL-t.

Az első adminfiókot megbízható operátor hozza létre. A jelszó legalább 14 karakter; stdinről vagy csak erre a parancsra beállított `ECMS_ADMIN_PASSWORD` környezeti változóból érkezik, nem CLI-argumentumból. Ne kerüljön a regiszterbe vagy verziókezelt fájlba.

```sh
pnpm admin:create owner@example.test --publisher
# Meglévő projekt explicit hozzárendelése egy már létező fiókhoz:
pnpm admin:grant owner@example.test <project-uuid> OWNER
pnpm dev
```

Az interaktív, látható jelszóbevitelt a CLI elutasítja; stdinhez a helyi titokkezelődet használd. Nincs alapértelmezett fiók/jelszó. A `--publisher` központi publikálási jogot ad az adott fióknak. Meglévő projektekhez senki nem kap automatikus hozzáférést. Új, adminból létrehozott projekt tulajdonosa a bejelentkezett felhasználó.

- Admin: `http://127.0.0.1:3000` — adminfiókos belépéssel.
- MCP: `http://127.0.0.1:4000/mcp` — OAuth access tokennel.
- Állapot: `http://127.0.0.1:4000/health`.
- REST-katalógus és toolsémák: `/openapi.json`, `/mcp-tools` — adminsessionnel.

Az `ADMIN_ORIGIN` pontosan egyezzen a böngészőben használt adminoriginnel; a `localhost` és `127.0.0.1` eltérő origin. A session HttpOnly cookie-t és CSRF-védelmet használ.

## Ügyféloldali csatlakozás

Az **AI integrations** oldalon másold ki az MCP URL-t. A saját, custom remote MCP connectort támogató AI-felületedben add hozzá; a rendszer a CMS adminbelépéshez és hozzájárulási oldalhoz irányít. Válassz egy projektet és jogosultságokat. Az ügyfélnek nincs szüksége terminálra, npm-re, konfigurációs fájlra vagy helyi MCP-processzre.

Ugyanitt láthatók a kapcsolatok, lejáratok, jogosultságok, visszavonások, jóváhagyási kérelmek és auditbejegyzések. A meglévő kapcsolat jogosultságai csak szűkíthetők; bővítéshez új OAuth-hozzájárulás kell. A visszavonás minden hozzá tartozó access/refresh tokent letilt.

A ChatGPT/Claude név kompatibilis remote connector lehetséges kliensét jelöli, nem ellenőrzött integrációt. Konkrét szolgáltatói fiókkal és MCP Inspectorral végzett kézi teszt még szükséges. A tesztelt kliens a hivatalos TypeScript MCP SDK.

## Modulfolyamat

1. Projektkontextus és telepített modulok lekérése, majd keresés a közös regiszterben.
2. Meglévő publikált modul konfigurálása vagy projektlokális deklaratív nézet-override.
3. Hiányzó funkciónál a külső AI elkészíti a `{files: {...}}` definíciót. A `generate_module_draft` csak validálja és projektdraftként tárolja; nem hív modellt.
4. JSON-sémák, kompatibilitás, függőségek, checksum és deklaratív tesztek validálása; JSON-előnézet.
5. Központi publikálási kérelem. A jogosult ember az adminban átnézi a pontos verziót, checksumot és forrást, és ellenőrzi a személyes/ügyféladatok, beállítások és titkok hiányát.
6. Jóváhagyott publikálás, majd külön telepítési kérelem és emberi jóváhagyás. Az AI végrehajtja a kérelmet, és megkapja az adminfunkció relatív URL-jét.

Az AI nem küldhet saját `approved: true` állítást. A jóváhagyás szerveroldalon tárolt, felhasználóhoz, projekthez, kapcsolathoz és konkrét payloadhoz kötött. A modultelepítés és a jóváhagyás végrehajtott állapota egy PostgreSQL-tranzakcióban készül. A jóváhagyott update/rollback/uninstall/rekordtörlés megváltozott kiinduló állapotnál új review-t igényel. Uninstall után a rekordok megmaradnak. Függőségek és helyi override-ütközések nem írhatók felül automatikusan.

Csak deklaratív JSON fut. Generált JavaScript, TSX, backend-kód, SQL, shell, csomagscript és executable teszt tiltott; a korábbi `module:build` parancs is blokkol. A manifest pontos szerződése: [MODULE_DEVELOPMENT.md](MODULE_DEVELOPMENT.md).

A `pnpm db:seed` és `pnpm module:register <könyvtár>` megbízható helyi operátori parancsok, kizárólag draftot regisztrálnak. Nem publikálnak. A seed nem hoz létre ügyfélprojektet, és nem rendel hozzá felhasználókat.

## Meglévő adatforrások

A fejlesztő `ProjectDataSource` sorokkal engedélyezhet adatforrásokat és mezőket, és a `createApp({dataAdapters})` szerződéssel adhat hozzá megbízható adaptert. Alapértelmezett művelet: `read`. Egy deklaráció nem tartalmazhat futtatható adapterkódot, SQL-t, hálózati URL-t vagy hozzáférési adatot. A modulok `dataSource` hivatkozással read-only Table/Stat/Chart nézetet jeleníthetnek meg. A szerver kizárólag engedélyezett mezőket ad vissza, és validálja a kimenetet.

Íráshoz név szerint engedélyezett, saját inputsémával rendelkező fejlesztői művelet, `data:write` és külön emberi jóváhagyás kell. Külső rendszernél az adapternek a kapott `idempotencyKey` alapján a célrendszerben is garantálnia kell az idempotenciát; külső hatás nem vonható be a CMS PostgreSQL-tranzakciójába. Adapter nélkül nincs külső adatkapcsolat. Részletek: [ARCHITECTURE.md](ARCHITECTURE.md).

## Ellenőrzés

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm test:browser
pnpm build
```

Az integrációs tesztek a helyi PostgreSQL-en kizárólag saját `ecms_test_<uuid>` sémát és ideiglenes storage-ot hoznak létre/törölnek. Az ottani publikálási jóváhagyások nem érintik a felhasználó regiszterét. Az E2E API a 4002 portot, a böngészőfixture a 3001/4001 portokat és külön `.next-browser` buildkönyvtárat használ. A böngészőtelepítés előfeltétele: `pnpm exec playwright install chromium`.

## Éles telepítés

A [MCP_SETUP.md](MCP_SETUP.md) tartalmazza a HTTPS reverse proxy, OAuth-discovery, élettartamok, csatlakoztatás és diagnosztika részleteit. Egyetlen központi API/MCP deployment szolgál ki minden ügyfelet; projekt/ügyfél szerint nincs új szerver.

Élesítéshez tényleges HTTPS-domain és tanúsítvány, tartós PostgreSQL/storage és mentés, helyes origin/Host-proxybeállítás, adminfiókok és tagságok, saját adatforrásadapterek, monitorozás, valamint kiválasztott külső kliensekkel végzett ellenőrzés szükséges. A közös rate limiter PostgreSQL-alapú; Vercelen a privát Supabase Storage biztosítja az immutable tárolást. A teljes deployment- és Claude-útmutató: [PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md). A jelszavas adminazonosítás működik; MFA/SSO, jelszó-visszaállítás és automatikus adatmegőrzési/lejárt-token takarítás nincs beépítve. A pénzügyi nézetek legfeljebb 100 betöltött rekord mintáját összesítik, ezt a UI jelzi; teljes havi riporthoz megbízható, előaggregált fejlesztői adatforrás szükséges.

## Supabase Auth belépés

A Supabase Authentication alatt létrehozott fiókok webes CMS-belépése és az első tulajdonos terminál nélküli aktiválása: [SUPABASE_AUTH_SETUP.md](docs/SUPABASE_AUTH_SETUP.md). Az ügyfelek projektjogai a Projects → Details → Project access panelen kezelhetők.


### Egyszerűsített privát modulfolyamat
A külső AI a `get_module_development_guide` eszközből kapja a formátumot. Validált draft után a `deploy_project_module` jóváhagyás nélkül telepíti vagy frissíti a privát modult. A `install_registry_module` meglévő közös modult telepít, a `change_project_module_version` frissít/visszaállít. Ezekhez továbbra is projektjog és `modules:write` scope szükséges. A megosztott publikálás, végleges rekordtörlés és külső írás jóváhagyásos marad.
