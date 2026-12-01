# Vercel + Supabase felkészítés – ellenőrzés

Dátum: 2026-12-01. Node.js 22.18.0, pnpm 12.23.0, Prisma 7.10.1, Next.js 16.4.6 Pages Router/Webpack.

| Ellenőrzés | Végső eredmény |
| --- | --- |
| `pnpm lint` | Sikeres |
| `pnpm typecheck` | Sikeres, root + admin |
| `pnpm test` | 12/12 sikeres |
| `pnpm test:e2e` | 17/17 sikeres a TAP összesítőben |
| `pnpm test:browser` | 6/6 sikeres, Chromium, közös originű Next API bridge |
| `NEXT_PUBLIC_API_URL= ECMS_NEXT_DIST_DIR=.next-build pnpm build` | Sikeres Prisma generate, typecheck és production Next build |
| `pnpm test:production` | Sikeres, lefordított Next szerver, tényleges HTTP |
| API function trace | 952 fájl; nulla `.env` fájl |

A külön `.next-build` könyvtár a fejlesztői szervert védi; ugyanaz a root `pnpm build` lánc fut. Az üres `NEXT_PUBLIC_API_URL` a Vercel same-origin konfigurációját ellenőrzi a lokális `.env` módosítása nélkül. A production smoke HTTPS-origint és Host fejlécet szimulál lokális HTTP-n; ellenőrzi a Secure/HttpOnly/SameSite=Lax `__Host-` cookie-t, health-et, token nélküli MCP challenge-et, discoveryt, PKCE-s authorization/consent/tokenváltást és az MCP initialize/tools/list válaszát.

Az integrációs tesztek két külön Fastify-példány közös loginlimitjét és sessionjét is ellenőrzik. Az összes DB-/browser-/production fixture csak saját `ecms_test_<uuid>` sémát és ideiglenes lokális storage-ot használ és töröl. A felhasználó meglévő adatbázisa, lokális storage-a és registryje érintetlen maradt. Nem történt production migráció, automatikus modulpublikálás vagy telepítés.

A Supabase Storage adapter tesztjei kontrollált HTTP-válaszokkal ellenőrzik az immutable írást, párhuzamos újrapróbálást, eltérő tartalom elutasítását, privát visszaolvasást, atomi snapshotot és 401/403/429/5xx fail-closed működést. Valódi Supabase projekt/bucket nem volt kijelölve, ezért Supavisor-, Storage-, RLS/Data API- és felhős hálózati végpontellenőrzés nem történt. A Vercel ingress IP-fejléc és a Fluid Compute suspend hook tényleges platform-életciklusa csak deploy után ellenőrizhető. Claude-fiókkal végzett kézi OAuth-csatlakoztatás és publikus TLS próba még szükséges.

A PostgreSQL-tesztek a meglévő nem blokkoló `pg` concurrent-query deprecation warningot jelzik; a tesztek sikeresek. A dependency install kizárólag `--ignore-scripts` módban fejeződött be; a Prisma generálása explicit repository buildlépés. Az eredeti Turbopack importfeloldási és Fastify bundling hibák javítása után a végső build és mindkét HTTP tesztréteg sikeres.

Telepítési lépések, pontos Vercel-változók, Supabase bucket/RLS/pooling és Claude-csatlakozás: [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md).

## Supabase Auth kiegészítés – végső ellenőrzés

A felhasználó kifejezett engedélye után az izolált helyi SQL/Prisma fixture-öket is lefuttattuk. A production adatbázist nem érintettük.

| Ellenőrzés | Eredmény |
| --- | --- |
| `pnpm lint` | Sikeres |
| `pnpm typecheck` | Sikeres |
| `pnpm test` | 16/16 sikeres |
| `pnpm test:e2e` | 19/19 sikeres, beleértve az SQL Editor installert |
| `pnpm test:browser` | 8/8 sikeres, Chromium |
| `NEXT_PUBLIC_API_URL= ECMS_NEXT_DIST_DIR=.next-build pnpm build` | Sikeres |
| `pnpm test:production` | Sikeres: Secure session, OAuth/PKCE, MCP initialize/tools/list |
| API function trace | Nulla `.env` fájl |

Az SQL Editor installer saját üres `ecms_test_<uuid>` sémában létrehozta a CMS-t, második futtatáskor megőrizte a rekordokat, majd a Prisma `migrate deploy` nem talált függő migrációt. A Supabase-auth E2E ellenőrzi a korábbi fiók ID-jának megőrzését, az egyszeri tulajdonos-bootstrapot, a projektjogosultságokat, az utolsó OWNER védelmét, a tiltott originű jelszóbeállítás elutasítását, a reset kérés általános válaszát és a törölt/újralétrehozott identity kizárását.

A Supabase SDK-t kontrollált HTTP-válaszokkal teszteltük; valódi Supabase Auth-, SMTP- és Vercel-callback próba az aktiválás után szükséges. Production Supabase- és Vercel-állapotot nem módosítottunk. Aktiválás: [SUPABASE_AUTH_SETUP.md](SUPABASE_AUTH_SETUP.md).
