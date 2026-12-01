# Admin REST és MCP HTTP API

Alapcím: a konfigurált PUBLIC_API_URL. Az aktuális Zod-sémákból képzett OpenAPI 3.1 dokumentum: `/openapi.json`; a dokumentált REST-végpontok adminsessiont igényelnek. A `/mcp-tools` géppel olvasható input/output JSON Schema-katalógus. Az MCP ettől külön `/mcp` végpont, OAuth bearerrel. Weboldal/page/runtime/public CRUD végpont nincs.

## Hitelesítés

| Method | Path                                      | Szerződés                                                       |
| ------ | ----------------------------------------- | --------------------------------------------------------------- |
| GET    | /health                                   | API/DB health; nem kér sessiont                                 |
| POST   | /auth/login                               | Admin Origin + `{email,password}`; HttpOnly cookie és csrfToken |
| GET    | /auth/session                             | Cookie → user és csrfToken                                      |
| POST   | /auth/logout                              | Cookie + Origin + X-CSRF-Token; session visszavonása            |
| GET    | /.well-known/oauth-protected-resource/mcp | Protected resource metadata, resource és AS                     |
| GET    | /.well-known/oauth-authorization-server   | Authorization server metadata                                   |
| POST   | /oauth/register                           | Public OAuth-client regisztráció; exact callback-lista          |
| GET    | /oauth/authorize                          | Code/PKCE/resource authorization indítása                       |
| GET    | /oauth/requests/:id                       | Adminsession; függő hozzájárulás és megengedett projektek       |
| POST   | /oauth/consent                            | Session + Origin + CSRF; `{requestId,projectId?,scopes,allow}`  |
| POST   | /oauth/token                              | JSON/form OAuth code- vagy refresh-csere                        |
| POST   | /oauth/revoke                             | JSON/form `{token,client_id,token_type_hint?}`; grantrevocation |
| POST   | /mcp                                      | OAuth-bearer, standard SDK JSON-RPC/Streamable HTTP             |

A GET/DELETE /mcp 405-öt ad. Hiányzó/hibás/lejárt/visszavont access: HTTP 401 WWW-Authenticate/resource_metadata. Hiányzó tool-scope: HTTP 403 insufficient_scope. A teljes OAuth folyamat: [MCP_SETUP.md](../MCP_SETUP.md).

Minden további REST-végpont cookie-sessiont kér; nem GET/HEAD művelethez a pontos admin Origin és X-CSRF-Token is kötelező. MCP-bearer nem használható ezekhez. A projektparamétert az aktuális tagság és role ellenőrzi. Az AI-toolokban nincs projectId.

## Projekt és rendszer

| Method     | Path                             | Művelet                                                                 |
| ---------- | -------------------------------- | ----------------------------------------------------------------------- |
| GET, POST  | /projects                        | Saját tagságok projektjei / új saját projekt `{name,slug,description?}` |
| GET, PATCH | /projects/:projectId             | Projektolvasás / admin-owner metadata módosítás                         |
| GET        | /overview                        | Csak hozzáférhető projektek számai/aktivitása, közös publikált verziók  |
| GET        | /system                          | MCP URL, transport, coreverzió és végrehajtási korlátok                 |
| GET        | /development-guide               | Reuse-first adminmodul-folyamat                                         |
| GET        | /audit-logs?projectId=&limit=100 | Csak saját, audit:read jogú projektek naplója                           |

## Registry

| Method | Path                                        | Művelet                                                       |
| ------ | ------------------------------------------- | ------------------------------------------------------------- |
| GET    | /registry?q=&type=&core=&limit=30&offset=0  | Lexikális full-text keresés                                   |
| POST   | /validation                                 | `{files}` validáció, checksum és deklaratív tesztek           |
| GET    | /registry/:slug                             | Közös modul metaadata és látható verziói                      |
| GET    | /registry/:slug/versions                    | Látható modulverziók                                          |
| GET    | /registry/:slug/versions/:version           | Manifest/státusz/checksum                                     |
| GET    | /registry/:slug/versions/:version/download  | `{checksum,files}` integritásellenőrzött csomag               |
| POST   | /registry/register                          | `{files}` központi draft; csak registryPublisher adminsession |
| POST   | /registry/:slug/versions/:version/validate  | Újravalidáció; registryPublisher                              |
| POST   | /registry/:slug/versions/:version/tests     | Deklaratív tesztvalidáció; registryPublisher                  |
| POST   | /registry/:slug/versions/:version/publish   | RegistryPublisher session, CSRF, `{approved:true,checksum}`   |
| POST   | /registry/:slug/versions/:version/deprecate | RegistryPublisher; `{reason}`                                 |

Nem publisher admin csak publikált registryverziókat láthat. Az AI nem használja ezeket a registry-írási REST-végpontokat; izolált ModuleDraftot készít, és szerveroldali emberi approvalt kér. A `{checksum,files}` letöltésből csak `{files}` küldhető új bundle-inputként.

## Telepítések és belső CRUD

Az installation base: `/projects/:projectId/installations/:id`.

| Method             | Path                                                | Művelet                                                                       |
| ------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------- |
| GET, POST          | /projects/:projectId/installations                  | Lista / publikált `{slug,version,configuration?:{}}` emberi telepítése        |
| GET, PATCH, DELETE | base                                                | Részletek / `{configuration?,enabled?}` / uninstall, adatmegőrzéssel          |
| POST               | base/update                                         | `{version}`; inkompatibilis adat és override-konfliktus blokkol               |
| POST               | base/rollback                                       | Előző verzió/konfiguráció                                                     |
| GET                | base/files                                          | Eredeti/effective fájlok és helyi diff                                        |
| PUT, DELETE        | base/overrides                                      | `{filePath,content}` mentés / `{filePath}` reset                              |
| GET                | base/view?path=admin/page.json                      | Deklaratív adminnézet                                                         |
| GET                | /projects/:projectId/admin-navigation               | Enabled adminPages menü                                                       |
| GET, POST          | /projects/:projectId/data/:slug/:collection         | Lapozott lista / validált `{data}` létrehozás                                 |
| PATCH, DELETE      | /projects/:projectId/data/:slug/:collection/:id     | Validált `{data}` módosítás / törlés                                          |
| GET                | /projects/:projectId/data-sources/:source?limit=100 | Fejlesztő által engedélyezett read-only forrás mezőszűrt/sémavalidált mintája |

A belső listázás query mezői: page/limit/q/filters; filters URL-kódolt JSON string-értékekkel. Írás `data:write`, modulkonfiguráció/lifecycle `modules:write`, olvasás a megfelelő read scope role-korlátját kéri. Ezek emberi adminműveletek; a távoli AI az approvalhoz kötött toolpárokat használja.

## AI-kapcsolatok és review

| Method | Path                                        | Művelet                                                   |
| ------ | ------------------------------------------- | --------------------------------------------------------- |
| GET    | /projects/:projectId/connections            | Projekt admin/owner: grantok, scope, lejárat, visszavonás |
| PATCH  | /projects/:projectId/connections/:id        | `{scopes}` csak szűkítés / `{revoke:true}`                |
| GET    | /projects/:projectId/approvals              | Projekt admin/owner: konkrét műveleti kérelmek            |
| POST   | /projects/:projectId/approvals/:id/decision | `{allow}` session/Origin/CSRF; publikálásnál publisher is |
| GET    | /projects/:projectId/drafts/:id             | Saját projekt teljes draftforrása és checksumja           |

A REST hibaszerződése `{error:{code,message,details?},requestId}`. Tipikus státuszok: 400 input; 401 auth; 403 tenant/role/scope/CSRF; 404 projekten belül nem található; 409 immutable/stale/idempotency/override/integrity konfliktus; 413 csomaglimit; 422 deklaráció/adatvalidáció; 429 rate limit. OAuth-protokoll endpointokon a szabványos `{error:string,error_description}` forma érvényes. Belső 500-as részlet csak szerverlogba kerül.
