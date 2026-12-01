# Admin-only architektúra

```mermaid
flowchart LR
  AI[Külső AI chat] -->|OAuth bearer / Streamable HTTP| MCP[Fastify /mcp]
  Human[Adminfiók / emberi review] --> UI[Next Pages / Chakra v3]
  UI -->|HttpOnly session / CSRF| API[Admin REST API]
  MCP --> Guard[Projekt és scope ellenőrzés]
  Guard --> Ops[Draftok és jóváhagyott műveletek]
  API --> Ops
  Ops --> Core[Platform / deklaratív runtime]
  Core --> DB[(Prisma 7.10.1 / PostgreSQL)]
  Core --> Storage[Immutable registry / projektmaterializációk]
  Ops --> Adapter[Fejlesztő által engedélyezett adatadapter]
```

A nyilvános weboldal forrása/routingja/SEO-ja nem része a végrehajtható platformnak. Nincs saját AI-provider vagy beszélgetési réteg. Az `apps/mcp` transport- és toolséma-adapter, a `packages/core` üzleti logika; a Fastify kérésenként hitelesít és scope-ot ellenőriz. Egy központi deployment és adatbázis szolgál ki több projektet. A projekt a tenant isolation határa, az OAuth grant pontosan egy projektet azonosít.

## Felelősségek

| Hely                       | Felelősség                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------- |
| apps/api/src/security.ts   | Adminsession, scrypt, tagság, OAuth/discovery/PKCE, tokenrotation és revocation        |
| apps/api/src/operations.ts | Projektdraftok, validáció, approval payload/fingerprint, adatadapterek, MCP dispatch   |
| apps/api/src/app.ts        | HTTP/Origin/Host/CSRF/RBAC/scope/rate-limit határok és admin REST                      |
| apps/mcp/src/index.ts      | Hivatalos SDK Streamable HTTP server, strict toolsémák, output és annotation           |
| packages/sdk               | Exportált manifest-, nézet-, backend-, JSON Schema- és tool-szerződés                  |
| packages/core              | Immutable regiszter, tranzakciós lifecycle, deklaratív CRUD, storage és tesztvalidáció |
| packages/database          | Prisma séma, hozzáadó SQL-migrációk                                                    |
| apps/admin                 | Saját adminbelépés, consent, integrációk/review/revoke, dinamikus modulnézetek         |

## Tranzakciók és integritás

A module lifecycle projektenként PostgreSQL advisory lock alatt fut. Az approval végrehajtása ugyanabban a tranzakcióban futtatja a core-műveletet, és menti a végrehajtott állapotot/eredményt. A registryverziók slug/version szerint immutable-ek, a forráscsomag checksumja a rendezett fájltérkép kanonikus JSON-jának SHA-256 lenyomata. Új tartalomhoz új SemVer kell, draftnál is.

A materializáció először staging könyvtárban készül, majd atomikus rename történik. A DB csak siker után aktiválja a pointert. Sikertelen storage/validáció/tranzakció nem hagy aktív féltelepítést; referenciátlan tartalomcímezett fájl maradhat, automatikus garbage collection nincs. Az install a publikálási státuszt, checksumot, manifestet, SemVert és telepített/engedélyezett függőségeket újraellenőrzi. Az update meglévő rekordokat is validál a célsémával; adatvesztés helyett DATA_MIGRATION_REQUIRED hibát ad. SQL-migrációt modul soha nem hajt végre.

A konfiguráció és override projektlokális. Frissítés/rollback upstream override-ütközésnél változatlanul hagyja a telepítést. Az uninstall nem törli a ModuleRecord sorokat; legacy PageComponent hivatkozás esetén adatmegőrzés céljából blokkolhat. Legacy oldaladat automatikusan nem kerül eltávolításra.

A `create_module_record` idempotenciakulcsa projekthez/modulhoz/gyűjteményhez kötött tartós MutationReceipt-et használ. Azonos kulcs és eltérő adat konfliktus; a receipt rekordtörlés után is megmarad. A receipt üzleti adatot tartalmazhat, ezért ugyanaz az adatvédelmi és megőrzési szabály vonatkozik rá, mint a rekordokra; az auditba nem másolódik.

## Adatforrás-szerződés

`createApp({dataAdapters: {bookings: adapter}})` csak megbízható szerverkódból konfigurálható. Az adapter `read({projectId,limit})` metódusa maximum 100 rekordot szolgáltat. A ProjectDataSource projectId/key/enabled/allowedFields/schema/allowedOperations sora engedélyezi a hozzáférést; önmagában sem a DB-sor, sem az adapter nem elegendő. A szerver a mezőket kivágja, majd a csökkentett sémával ellenőrzi a kimenetet. A fejlesztő felelőssége, hogy az adapter a kapott projektazonosítót helyesen kösse a külső rendszer tenantjához.

Opcionális írási szerződés: `operations[name] = {inputSchema, execute({projectId,data,idempotencyKey})}`. Név szerinti DB-engedély, validált input, data:write és emberi approval szükséges. A visszatérő külső adatot a CMS nem továbbítja: csak műveleti státuszt ad. A külső rendszerben való tartós idempotencia az adapter feltétele, mert a PostgreSQL-tranzakció nem tud külső hatást rollbackelni. Általános HTTP/SQL/DB tool nincs.

A deklaratív Table/Stat/Chart `dataSource` tulajdonsága az admin-sessionnel védett read-only végpontot hívja. A belső CRUD külön izolált ModuleRecord-modelleket használ. A grafikonok és sum metrikák maximum 100 rekord mintáját mutatják; teljes havi összehasonlításhoz a fejlesztő által előaggregált forrás adhat korrekt adatot.

## Üzemeltetési határok

A keresés PostgreSQL full-text lexikális keresés, külső embedding nélkül. A storage-adapter fejlesztéskor lokális, productionben privát Supabase Storage; a limiter PostgreSQL-ben atomi, közös állapotot használ. A Vercel Node.js belépési pontot és poolingot a [production útmutató](docs/PRODUCTION_DEPLOYMENT.md) írja le. Az identity táblák FK-kat használnak; a tenantvédelmet a kérésenkénti alkalmazásszintű project/RBAC/scope ellenőrzés biztosítja, a PostgreSQL RLS pedig a közvetlen Data API-hozzáférést tiltja; nem tenantonkénti DB-policy. A core szolgáltatást csak a hitelesítő HTTP-határon vagy megbízható helyi operátori kódból szabad használni. Nincs általános script/runtime sandbox, mert nincs generált kódfuttatás.
