# Admin-only remote MCP – megvalósítási jelentés

A korábbi helyi, hitelesítés nélküli stdio és weboldalbuilder helyett központi HTTP MCP és hitelesített adminplatform működik. A kliens külső AI-chat; a CMS nem hív modellt és nem kezel beszélgetést.

## Megvalósított működés

- Hivatalos SDK Streamable HTTP POST transport, eszközfelderítés, strict input/output JSON Schema, read-only/destructive/idempotent annotationök és strukturált hibák.
- OAuth discovery/protected resource metadata, public client regisztráció, exact callback/resource, PKCE S256, egyszer használatos kód, lejárat, refresh rotation/replay revocation, bearer scope challenge.
- Scrypt adminfiók, HttpOnly cookie-session, Origin/Host/CORS/CSRF-védelem, projekt-membership és OWNER/ADMIN/EDITOR/VIEWER szerepek. A tenantkontextust a szerver határozza meg.
- AI integrations adminoldal: másolható remote URL, szolgáltatófüggetlen útmutatás, consent, scope-szűkítés, revoke, konkrét operation review és audit.
- Izolált moduldraft, bundle-validáció és JSON-előnézet; külön publisher emberi review, checksumhoz kötött központi publikálás; külön telepítési approval. Szöveges vagy AI-boolean jóváhagyás nincs.
- Immutable, több projektben újrahasználható registry; deklaratív adminnézetek, automatikus navigáció, konfiguráció/override, verzió/update/rollback; konfliktus- és meglévőadat-ellenőrzés.
- PostgreSQL-tranzakcióhoz kötött approval execution és lifecycle, idempotens install/approval/record create; hibás storage és inkompatibilis adatok nem hoznak létre aktív féltelepítést. Uninstall megőrzi a rekordokat.
- Fejlesztői adapterhez és projektenkénti field/operation allowlisthez kötött külső adatforrás; default read-only, jóváhagyott validált név szerinti írás; izolált belső gyűjtemények.
- Weboldal/page/runtime/public CRUD útvonalak és toolsémák eltávolítása; COMPONENT/component/publicCreate/public:submit capability és JS/TSX/backend/SQL/script futtatás blokkolása. A régi adatbázistáblák és tárolt források megmaradnak.

A részletes szerződés a README, MCP_SETUP, ARCHITECTURE, MODULE_DEVELOPMENT, SECURITY és API dokumentumokban, a tényleges toolsémák a generált MCP_TOOLS dokumentumban szerepelnek.

## Ellenőrzési módszer

A unit tesztek a manifest/nézet/config/backend deklarációkat, titokmintákat, útvonalakat, checksumot, immutable storage-ot, symlink-védelmet és atomikus materializációt vizsgálják. A PostgreSQL integrációs tesztek tényleges HTTP MCP-n, hivatalos SDK-klienssel ellenőrzik a discoveryt és module lifecycle-t; külön tesztelik az OAuth code/PKCE/refresh/role/scope/expiry/revoke/rate-limit határokat, tenantblokkolást, külső forrás-allowlistet és jóváhagyott írást, adatmegőrzést és rollbacket. A Chromium-tesztek a tényleges adminbelépést, modulnézet/CRUD-t, human review-t, OAuth consentet/revoke-ot és eltávolított webroutingot használják.

A tesztek saját `ecms_test_<uuid>` sémákban és ideiglenes storage-ban futnak. A felhasználó regiszterében semmilyen verzió nem lett automatikusan publikálva. A tesztfixture jóváhagyásai csak saját tesztadatokra érvényesek.

Végső ellenőrzés, 2026. november 30.:

| Ellenőrzés                                | Eredmény                                                       |
| ----------------------------------------- | -------------------------------------------------------------- |
| pnpm lint                                 | Sikeres                                                        |
| pnpm typecheck                            | Sikeres                                                        |
| pnpm test                                 | 10/10 sikeres                                                  |
| pnpm test:e2e                             | 16/16 sikeres a TAP összesítő szerint                          |
| pnpm test:browser                         | 6/6 sikeres, Chromium                                          |
| ECMS_NEXT_DIST_DIR=.next-build pnpm build | Sikeres Prisma generate, typecheck és produkciós Next.js build |

A külön buildkönyvtár a már futó fejlesztői szervert védi; ugyanaz a `pnpm build` lánc futott. A PostgreSQL-tesztekben nem blokkoló `pg` concurrent-query deprecation warning látható. Publikus HTTPS-deployment nem történt, a migrációt csak izolált tesztsémákban alkalmaztuk. A 31 MCP-tool teljes sémája a [MCP_TOOLS.md](MCP_TOOLS.md) katalógusban található.

## Éles használat előfeltételei és korlátai

Valódi HTTPS-domain/TLS és proxykonfiguráció, migráció alkalmazása, tartós DB/storage/backup, provisionált adminfiókok és tagságok, saját fejlesztői adatadapterek, monitorozás és adatmegőrzési eljárás szükséges. A megvalósítás nem jelent független biztonsági auditot.

A telepített SDK legújabb támogatott protokollja 2025-11-25; a 2026-07-28 protokoll natív támogatását nem állítjuk. Konkrét ChatGPT/Claude-fiókkal, publikus HTTPS-domainnel és MCP Inspectorral kézi ellenőrzés még nincs. A Vercel/Supabase felkészítés a limitert közös PostgreSQL-állapotra, a production storage-ot privát Supabase bucketre cseréli; részletek: [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md). MFA/SSO és lejárt-token/receipt garbage collection nincs. A választható Supabase Auth módban emailes meghívó/jelszóbeállítás és jelszó-reset elérhető; aktiválás: [SUPABASE_AUTH_SETUP.md](SUPABASE_AUTH_SETUP.md). A pénzügyi metrikák maximum 100 rekord mintáját összesítik; teljes riporthoz előaggregált megbízható forrás szükséges. Külső írás retry-idempotenciáját a céladapternek is biztosítania kell. A titokscanner mellett a személyes/ügyféladatok kizárásához emberi source review kell.
