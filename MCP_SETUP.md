# Remote MCP telepítés és használat

Az MCP-szerver a Fastify API `/mcp` végpontján fut. A hivatalos TypeScript SDK Streamable HTTP transportját használja, kérésenként új, állapotmentes szerverpéldánnyal; nincs közös mutable projektkontextus vagy ügyfelenkénti deployment. POST-kérést fogad, JSON-válasszal; önálló SSE-előfizetés és sessiontörlés nincs, GET/DELETE esetén 405/Allow: POST a válasz. A telepített SDK által támogatott protokollverziók 2025-11-25 és korábbi kompatibilis verziók; a 2026-07-28 protokoll natív támogatását nem állítjuk. A kliensnek kompatibilis verzióra kell egyeztetnie.

Az implementáció az [MCP authorization specifikáció](https://modelcontextprotocol.io/specification/latest/basic/authorization) resource/audience-, PKCE-, metadata/discovery- és tokenkezelési követelményeire épít. Az SDK transportkorlátja és a külső kliensek tényleges kompatibilitása külön ellenőrzendő.

## Központi szerver

```dotenv
NODE_ENV=production
API_HOST=127.0.0.1
API_PORT=4000
PUBLIC_API_URL=https://cms-api.example.com
ADMIN_ORIGIN=https://cms.example.com
API_URL=https://cms-api.example.com
NEXT_PUBLIC_API_URL=https://cms-api.example.com
STORAGE_ROOT=/var/lib/evolving-cms/storage
# DATABASE_URL a titokkezelőből, ne kerüljön verziókezelésbe
```

A példadomaineket tényleges domainekre cseréld. Az admin és API ugyanazon site alatti HTTPS-origineken legyen; a session SameSite=Lax cookie-t használ. HTTP csak fejlesztői loopback környezetben megengedett. Production esetén a nem HTTPS-origin indulási hibát okoz.

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm build
pnpm --filter @evolving/api start
pnpm --filter @evolving/admin start
```

A folyamatokat szolgáltatáskezelő indítsa. A TLS-t megbízható reverse proxy terminálja; a Fastify nem bízik tetszőleges Forwarded/X-Forwarded fejlécben. A proxy őrizze meg a konfigurált publikus Host fejlécet, és továbbítsa az Authorization, Origin, Accept és MCP-Protocol-Version fejléceket. A `/mcp`, `/.well-known/*`, `/oauth/*` és `/auth/*` útvonalak nem cache-elhetők. Ne naplózzon tokent, cookie-t, OAuth-kódot vagy request bodyt. A bodylimit legalább a támogatott, maximum 2 MiB-os csomagot engedje. Az admin/API tűzfalszabályai ne tegyék közvetlenül elérhetővé a PostgreSQL-t vagy storage-ot.

A registrybundles és projektmaterializációk tartós storage-on legyenek, PostgreSQL-mentéssel együtt. A közös limiter PostgreSQL-alapú, productionben Supabase Storage használatos. Vercelhez és a Claude csatlakoztatásához kövesd a [production útmutatót](docs/PRODUCTION_DEPLOYMENT.md); ebben a topológiában az admin és a Fastify API azonos originen fut.

## OAuth 2.1 folyamat

- Protected resource metadata: `/.well-known/oauth-protected-resource/mcp`, gyökér-alias: `/.well-known/oauth-protected-resource`.
- Authorization server metadata: `/.well-known/oauth-authorization-server`.
- Public client regisztráció: `POST /oauth/register`; `token_endpoint_auth_method=none`; kizárólag exact HTTPS/loopback HTTP callback, credential és fragment nélkül. A szerver nem tölt le kliens által megadott URL-t.
- Authorization: `GET /oauth/authorize`; `response_type=code`, exact `client_id`/`redirect_uri`, `resource=<canonical /mcp URL>`, PKCE S256, opcionális state, kért scope-ok. A szerver a CMS hozzájárulási oldalra irányít.
- Az ember saját adminfiókkal belép, projektet választ, és jogosultságokat ad. A hozzájárulás CSRF-védett, sessionhöz kötött POST; a kód két percig érvényes és egyszer használható. A válasz visszaadja a state-et és az issuer `iss` paramétert.
- Token: `POST /oauth/token`, JSON vagy application/x-www-form-urlencoded. A kódcsere megköveteli a pontos resource-t, callbacket és verifier-t. Nincs implicit/password/client-credentials grant vagy AI-provider-specifikus OAuth.
- Access token: 1 óra; grant/refresh: legfeljebb 30 nap; adminsession: 8 óra; függő hozzájárulás: 10 perc; műveleti jóváhagyás: 1 óra.
- Refresh rotation: minden frissítés új refresh tokent ad; felhasznált refresh ismétlése az egész grantot visszavonja. Az eredeti kód ismételt használata sikertelen.
- `POST /oauth/revoke` vagy az admin AI integrations oldala a teljes grantot visszavonja. Minden MCP-kérés újraellenőrzi a lejáratot, visszavonást, felhasználót és az aktuális projekttagságot.

A kódok, bearer/refresh tokenek és sessionazonosítók véletlen 256 bites opaque értékek; az adatbázis SHA-256 lenyomatot tárol. Nem fogadunk el más issuer tokenjét, querystringben küldött access tokent, adminsessiont MCP-bearer helyett vagy MCP-bearert admin REST-session helyett.

Hiányzó/lejárt/visszavont access: HTTP 401 és WWW-Authenticate/resource_metadata. Hiányzó scope: HTTP 403, insufficient_scope és szükséges scope. Egyéb toolhibák strukturált `isError`/`{error:{code,message,details?}}` választ adnak. A jogosultsági annotation csak klienshint; a szerver külön ellenőriz.

## Jogosultságok és emberi review

| Szerep        | Felső jogosultsági korlát                                           |
| ------------- | ------------------------------------------------------------------- |
| VIEWER        | project:read, modules:read, data:read                               |
| EDITOR        | Olvasás, data:write, audit:read                                     |
| ADMIN / OWNER | A projekt összes MCP-scope-ja; kapcsolatok és jóváhagyások kezelése |

A grant az ebből és a felhasználó által választott scope-okból képzett részhalmaz. Registry-publikáláshoz az approver külön `registryPublisher` joga is szükséges, amelyet az AI nem állíthat. A szerver nem fogad el projectId-t tool-inputként.

Install/publish/update/rollback/uninstall/rekordtörlés és külső adatforrásírás előkészítésből és végrehajtásból áll. Az AI megkapja a review URL-t, az ember az adminban jóváhagy, majd a kliens `get_approval_status` után végrehajtja. A jóváhagyást más kapcsolat, projekt vagy felhasználó nem használhatja fel. A végrehajtás újraellenőrzi a jóváhagyó aktuális jogát is. Az ismételt sikeres végrehajtás a tárolt eredményt adja vissza.

## Csatlakoztatás és diagnosztika

Az ügyfél az adminoldalról másolt URL-t adja a saját remote MCP connectorához. A kliensnek Streamable HTTP-t, metadata discoveryt, public-client regisztrációt és OAuth code/PKCE/resource folyamatot kell támogatnia. Az egyes chatfelületek csomag- és szervezetfüggő connector-elérhetősége a kliens saját dokumentációjában ellenőrizendő. Nem telepítünk kliensoldali npm-csomagot, nem írunk a felhasználó AI-konfigurációjába.

A `pnpm test:e2e` valódi HTTP-n a standard SDK Client/StreamableHTTPClientTransport segítségével végez discoveryt és module lifecycle műveleteket, és külön ellenőrzi az OAuth endpointokat. A `pnpm test:browser` a tényleges böngészős login/consent/review/revoke folyamatot teszteli. Ezek izolált helyi tesztek, nem ChatGPT/Claude-fiókos vagy publikus HTTPS-domaines bizonyítékok.

Élesítéskor MCP Inspectorban is ellenőrizd a Streamable HTTP URL-t, az OAuth discoveryt, a tools/list sémákat és egy read-only toolhívást. Ez a kézi Inspector-ellenőrzés még nincs elvégezve. Konkrét külső AI-klienssel csak tényleges teszt után állítható sikeres integráció.
