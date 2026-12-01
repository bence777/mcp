# Evolving CMS – Vercel + Supabase production

## Topológia és biztonsági modell

Egyetlen Next.js Pages Router Vercel projekt szolgálja ki az adminfelületet és a Fastify API-t. A Node.js API Route (`src/pages/api/cms/[...path].ts`) a nyers HTTP request/response objektumot adja a Fastifynak; nincs belső HTTP-hívás, `listen()`, háttérfolyamat vagy helyi fájlírás. A Fastify példány és a korlátozott Prisma/pg pool meleg példányon újrahasznosul. A hivatalos `@vercel/functions` `attachDatabasePool()` hook a Fluid Compute felfüggesztése előtt elengedi az idle kapcsolatokat. Az MCP szerver és transport minden kéréshez külön készül.

| Cél | URL |
| --- | --- |
| Admin | `https://cms.example.com` |
| Admin REST API | `https://cms.example.com/api/cms/...` |
| REST OpenAPI | `https://cms.example.com/api/cms/openapi.json` |
| Remote Streamable HTTP MCP | `https://cms.example.com/mcp` |
| OAuth metadata | `https://cms.example.com/.well-known/oauth-authorization-server` |
| Protected resource metadata | `https://cms.example.com/.well-known/oauth-protected-resource/mcp` |
| OAuth public endpoints | `/oauth/register`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke` |
| Emberi consent | `/oauth/consent` (adminoldal) |

Az adminazonosság továbbra is saját scrypt/jelszó + HttpOnly `__Host-ecms_session` cookie. Supabase Auth az `AUTH_PROVIDER=supabase` beállítással használható; aktiválás és ügyfélbeléptetés: [SUPABASE_AUTH_SETUP.md](SUPABASE_AUTH_SETUP.md). A cookie Secure, Path=/, SameSite=Lax, Domain attribútum nélkül. Ugyanaz a publikus HTTPS-origin kell az adminnak és az API-nak. Az exact Host/Origin/CSRF, PKCE S256, callback/resource egyezés, szerepkör- és scope-ellenőrzés, refresh replay revocation, emberi publikálási/telepítési approval és audit megmarad. Nincs LLM-hívás, beszélgetéskezelés vagy publikus weboldal-runtime.

Minden tartós állapot PostgreSQL-ben van: admin-session, OAuth request/code/grant/access/refresh token, approval, idempotency receipt, registry, rekord, konfiguráció, audit és rate limiter. A limiter atomi PostgreSQL upsertet és DB-időt használ; külön szűk login/OAuth limitekkel, hiba esetén fail-closed módon. A kulcs SHA-256 hash, nyers IP-t nem tárol. Vercelen kizárólag az ingress által megadott `x-vercel-forwarded-for` használható; hiánya/hibája 503. Nincs `trustProxy=true` vagy kliensoldali X-Forwarded-For bizalom. Külső reverse proxy hozzáadása külön tesztet igényel.

## 1. Supabase beállítások

1. Válassz külön production Supabase projektet és az adatokhoz megfelelő régiót. A Vercel-konfiguráció `fra1`; más Supabase-régiónál módosítsd az `apps/admin/vercel.json` régióját.
2. A Connect panelből másold ki a **transaction pooler** címet (6543) runtime-hoz és a **session pooler** címet (5432) migrációhoz. A session pooler IPv4-ről is elérhető; IPv6-hálózatról a direct DB-cím is használható migrációra. Ne találgasd a pooler hosztját. A jelszót URL-encode-old. `sslmode=verify-full` használatos; TLS-ellenőrzést ne kapcsold ki. Ha a projekt saját CA-t kíván, a Supabase Connect panel szerinti tanúsítványláncot kell telepíteni.
3. Az alkalmazás a `public` sémát használja productionben. A transaction pooler nem őriz sessionváltozókat; a runtime nem állít `search_path` opciót a public sémához, nem használ névvel ellátott prepared statementet vagy session advisory lockot. A meglévő tranzakcióhoz kötött advisory lockok megmaradnak. Más séma csak direct/session kapcsolaton támogatott, például az izolált tesztekben.
4. **Kapcsold ki a Data API-t** a dedikált CMS-projektben. A böngésző kizárólag a CMS API-val kommunikál. A Prisma migráció az összes CMS-táblán RLS-t kapcsol be és visszavonja a PUBLIC/anon/authenticated jogokat; nem ad klienspolicyt. Az adatbáziskapcsolat a táblák tulajdonosának jogosultságát használja. A `postgres` kapcsolat kezdeti üzembe helyezéshez használható; későbbi külön runtime role esetén csak a CMS-táblák szükséges jogait add, és külön ellenőrizd az RLS-t. Migrációhoz tulajdonosi jog kell.
5. Futtasd a [deploy/supabase-storage.sql](../deploy/supabase-storage.sql) fájlt a SQL Editorban. Ez létrehozza az `ecms-modules` **private** bucketet 2 MiB objektumlimittel. Meglévő bucketet nem ír át; public bucket esetén leáll. Ne adj anon/authenticated Storage-policyt erre a bucketre. Dedikált projektet használj; más alkalmazás széles `storage.objects` policyja hozzáférést engedhetne.
6. Az API Keys oldalon hozz létre szerveroldali secret key-t (`sb_secret_...`). A CMS ezt kizárólag backend `apikey` fejlécben használja; a legacy service_role JWT is támogatott. Soha ne tedd `NEXT_PUBLIC_*` változóba. Publishable/anon kulcsot nem kell megadni.
7. Állíts be tartós backupot, szükség szerint PITR-t, külön objektummentést, monitorozást és költségriasztást. A DB-backup nem helyettesíti a Storage-objektumok mentését.

A Supabase Storage adapter `x-upsert=false` feltöltéseket végez. Létező objektum esetén csak a byte-azonos tartalom fogadható el; eltérés 409. A telepített revízió egyetlen `bundle.snapshot.json` objektum, így nincs félkész fájlkészlet. A registry source path, checksum és adatbázisreferencia nem változik. A JSON-bundle soha nem hajt végre frontend/backend kódot vagy SQL-t.

## 2. Adatbázis és meglévő adatok átvitele

A repository gyökeréből, megbízható operátori környezetben, a production URL-eket titokkezelőből exportálva:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm db:generate
pnpm db:migrate
```

A `db:migrate` a `DIRECT_URL`-t használja, és csak annak hiányában a `DATABASE_URL`-t. Ne használd a `prisma migrate reset` / `db push --force-reset` parancsokat. A build szándékosan **nem** migrál: a migrációt egyszer, ellenőrzött release-lépésben futtasd, a hozzá tartozó alkalmazásverzió forgalomba engedése előtt. A változás verziózott Prisma migráció: `20261201090000_serverless_state` (limiter + RLS); a régi migrációk érintetlenek.

Meglévő lokális adatbázis átvitelénél először állítsd le az írásokat, és mentsd a DB-t és a teljes helyi storage-ot. Az eredeti rendszert őrizd meg visszaállításhoz. Üres, dedikált Supabase célba a helyi **public séma** teljes dumpját töltsd be, a `_prisma_migrations` táblával együtt. Példa, külön exportált `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE` változókkal:

```sh
# Forráskapcsolat: lokális PostgreSQL
pg_dump --format=custom --schema=public --file=ecms.dump
# Ezután a változók a cél Supabase SESSION/direct kapcsolatra mutassanak.
pg_restore --no-owner --no-acl --exit-on-error --dbname=postgres ecms.dump
pnpm db:migrate
pnpm storage:migrate
```

Ne használd a `--clean` kapcsolót. Nem üres céladatbázisnál előbb külön restore-próba és ütközésvizsgálat szükséges, ne egyesítsd automatikusan a két adatbázist. A dump bizalmas adat és tokeneket is tartalmaz: titkosítva tárold, ne commitold.

A `storage:migrate` a `STORAGE_ROOT` alatti helyi szöveges fájlokat azonos objektumkulccsal másolja, minden másolatot visszaolvasva ellenőriz. Nem töröl és nem ír felül, újrafuttatható, symlinket elutasít. A forrásstorage-ot a verifikált átállásig őrizd meg. Ezt helyben futtasd, nem Vercelen. Ha az eredeti origin változik, az OAuth resource-kötés miatt a régi AI-kapcsolatokat vond vissza az adminban, és csatlakoztasd újra a klienseket. Minden rekordot, registry-verziót és approvalt megőrzünk.

Új adatbázisnál admin provisioning:

```sh
# ECMS_ADMIN_PASSWORD: egyszeri titok a titokkezelőből, legalább 14 karakter.
pnpm admin:create owner@example.com --publisher
# Meglévő projekt esetén:
pnpm admin:grant owner@example.com EXISTING_PROJECT_UUID OWNER
```

Az első projekt az adminból hozható létre. Opcionális `pnpm db:seed` csak a példamodulokat regisztrálja draftként a konfigurált Supabase Storage-ba. Publikálást és telepítést továbbra is hitelesített ember hagy jóvá az adminban, konkrét verzió/checksum alapján. Az adminjelszót ne tárold Vercel env-ben.

## 3. Vercel projekt és környezeti változók

Importáld a teljes pnpm monorepot, **Root Directory: `apps/admin`**, Framework: Next.js, Node.js **22.x**. Engedélyezd a rooton kívüli workspace-források buildbe foglalását. Az `apps/admin/vercel.json` tartalmazza a root workspace install/build parancsot és a régiót. Fluid Compute legyen bekapcsolva. A build `pnpm build`, Webpackkel; ez szükséges a backend ESM `.js` importjai mögötti TypeScript feloldásához. Nem Edge runtime és nem statikus export.

Production környezet:

| Változó | Pontos érték/szerep |
| --- | --- |
| `DATABASE_URL` | `postgresql://postgres.PROJECT_REF:ENCODED_PASSWORD@DASHBOARD_POOLER_HOST:6543/postgres?sslmode=verify-full&schema=public` (transaction pooler) |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` – a rögzített `pnpm@12.23.0` használatához |
| `DATABASE_POOL_MAX` | `3` (példányonként; 1–20 között validált) |
| `PUBLIC_API_URL` | `https://cms.example.com` – origin, nincs záró path/query |
| `ADMIN_ORIGIN` | `https://cms.example.com` – ugyanaz az origin |
| `STORAGE_PROVIDER` | `supabase` |
| `SUPABASE_URL` | `https://PROJECT_REF.supabase.co` |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` szerveroldali secret key, Sensitive |
| `SUPABASE_STORAGE_BUCKET` | `ecms-modules` |

A `DATABASE_URL` is Sensitive. A `NODE_ENV=production` és `VERCEL` változókat a platform adja; ne írd felül. **Ne állíts be** `NEXT_PUBLIC_API_URL`, `API_URL`, `API_HOST`, `API_PORT`, `STORAGE_ROOT`, `ECMS_ADMIN_PASSWORD` vagy LLM API-kulcsot. A frontend a saját origin `/api/cms` útvonalát használja. A `DIRECT_URL` migrációs titok: a release-gépben szükséges, a Vercel runtime/build nem igényli, ezért ott célszerű kihagyni. Értéke a session pooler 5432 vagy direct DB URL TLS-ellenőrzéssel.

A lokális `.env` változatlanul használható Docker-fejlesztéshez. Soha ne töltsd fel Vercelbe és ne commitold. Production env-eket ne másolj Preview környezetbe: külön Supabase projekt/branch és storage kell. A Preview origin nem jogosult a production API-ra. Hitelesítéshez stabil origin szükséges; tetszőleges preview hostok allowlistre vétele tiltott.

A production HTTPS-domain legyen elérhető az OAuth discovery és MCP kliensek számára Vercel bejelentkezési fal nélkül. A CMS saját hitelesítése és authorizationje végig kötelező marad. A Preview Deployment Protection maradhat bekapcsolva. A Vercel Firewall ne tegyen interaktív böngészőchallenge-et a `/mcp`, `/oauth/*` és `/.well-known/*` végpontokra.

## 4. Claude csatlakoztatása

1. A CMS-ben hozz létre adminfiókot és adj tagságot a kívánt projekthez. Ellenőrizd az **AI integrations** oldalon a `https://cms.example.com/mcp` URL-t.
2. Claude web/desktop felületen: **Settings → Connectors → Add custom connector** (az aktuális felületen a Customize → Connectors alatt is megjelenhet). Név: Evolving CMS; URL: `https://cms.example.com/mcp`. OAuth client ID/secret és rögzített Authorization fejléc nem szükséges: dinamikus kliensregisztráció + PKCE public client működik.
3. Válaszd a **Connect** műveletet. A CMS saját HTTPS adminoldalán jelentkezz be, válaszd ki a projektet és a minimálisan szükséges scope-okat, majd hagyd jóvá a consentet. A callbacket a kliens regisztrálja; a szerver a regisztrált callback pontos egyezését ellenőrzi. Supabase Auth redirect allowlist nem kell.
4. Claude-ban engedélyezd a connectort a beszélgetéshez. Első kérésként kérd a projektkontextust, a telepített modulokat és a registry keresését. Az írást/publikálást/telepítést az adminban megjelenő konkrét approvalok korlátozzák.
5. Az **AI integrations → Revoke access** azonnal visszavonja a grantet. A szerepkörváltozás és letiltott adminfiók a következő kérésnél érvényesül.

Team/Enterprise esetén a szervezeti adminnak előbb engedélyeznie kell a custom connectort. Ez remote HTTP connector, nem lokális stdio Desktop extension. A CMS-nek nem kell Anthropic/OpenAI API-kulcs.

## 5. Ellenőrzés és üzemeltetés

Production smoke újrafuttatása az előzetesen felépített `.next-build` könyvtárral: `pnpm test:production`. Ez valódi production Node/Next folyamatot indít, de csak a saját izolált tesztsémáját és lokális ideiglenes storage-át használja; nem valódi TLS-terminációt vagy felhős ingress-t tesztel.

A részletes teszteredményeket a [PRODUCTION_VERIFICATION.md](PRODUCTION_VERIFICATION.md) rögzíti. Deploy után a saját domainen is ellenőrizd:

- `GET /api/cms/health`: 200 és DB-elérés.
- OAuth discovery: a végleges HTTPS-originre mutat, a resource pontosan `/mcp`.
- Token nélküli `POST /mcp`: 401 + `WWW-Authenticate` metadata challenge.
- Admin login/CSRF, projekttagság, consent, MCP initialize/tools/list/tools/call, refresh és revoke.
- Draft regisztrálás, emberi checksum-review, publikálás, telepítési approval, rekordmódosítás, új folyamat/példány után visszaolvasás és rollback.
- Anon/publishable kulccsal nem olvasható CMS-tábla vagy bucketobjektum; a privát objektum public URL-en nem tölthető le.

A lejárt limiterkulcsok takarításához Supabase Cronban napi SQL-jobot állíts be:

```sql
DELETE FROM public."RateLimitBucket" WHERE "expiresAt" < now() - interval '1 day';
```

Ez kizárólag lejárt limiter-állapotot töröl, a működés nem függ a job futásától. Audit/receipt/OAuth token takarítást külön adatmegőrzési döntés nélkül ne automatizálj; a refresh-replay nyomainak túl korai törlése gyengítené a védelmet. Monitorozd a pooler várakozást, 429/5xx hibákat, függvénytartamot, DB- és storagekvótát. A limiter DB-terhelése kérésenként egy upsert; nagy forgalomnál edge WAF limit adható elé, a közös alkalmazásszintű limiter megtartásával.

## Vercel-korlátok és egyszerű alternatíva

A jelenlegi admin + stateless Streamable HTTP MCP megbízhatóan illeszthető a Vercel Node.js request/response modelljéhez. Nincs tartós SSE GET stream, WebSocket, MCP session-memory vagy háttérben tovább futó munka. A POST válasza JSON; ez Streamable HTTP, nem egy örökké nyitott kapcsolat. A route maximuma **60 másodperc**, és a Vercel csomagodnak ezt támogatnia kell. A kliens 25 másodperces request timeoutja és a Fastify 2 MiB body limitje változatlan; a platform aktuális payload/tartam/pooler korlátait is figyelembe kell venni. Nagy listákhoz továbbra is lapozás kell. A Vercel 4,5 MB-os function payload határa feletti válasz nem támogatott.

Tartós SSE push, hosszú adatadapter-munka, háttérjob és a jelenlegi `apps/api/src/server.ts` folyamatos szerverfolyamata **nem** futtatható Vercel requesten túl megbízhatóan. Ha ilyen kell, a legegyszerűbb alternatíva: az admin Vercelen, a meglévő Fastify Node.js 22 API Render/Railway/Fly.io állandó processzként, ugyanazzal a Supabase DB-vel és Storage-gal. Ne nyiss CORS-t `*`-ra és ne válts SameSite=None cookie-ra: használj saját közös site alatti `cms.example.com` / `api.example.com` domaineket, pontos HTTPS-origin konfigurációval. Az alternatív proxyhálózaton a kliens IP-k megbízható átadását külön, ismert proxyhoz kötött beállítással kell megoldani; alapból a socket IP szerinti limit szigorúbb lehet. A Vercel-only konfiguráció nem igényli ezt az alternatívát.

Publikus felhős deploy, valódi Supabase Storage végpont és Claude-fiókos kézi próba külön release-ellenőrzés; lokális teszt/build ezek sikerét nem bizonyítja.

## Hivatalos források

- [Supabase: Prisma](https://supabase.com/docs/guides/database/prisma), [Postgres kapcsolatok/pooling](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase: immutable alapfeltöltés és ütközés](https://supabase.com/docs/guides/storage/uploads/standard-uploads), [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Vercel: Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js), [Corepack és build](https://vercel.com/docs/builds/configure-a-build), [function limitek](https://vercel.com/docs/functions/limitations), [Fluid Compute pool-kezelés](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#attachdatabasepool), [megbízható ingress headerek](https://vercel.com/docs/headers/request-headers)
- [Claude: remote custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
