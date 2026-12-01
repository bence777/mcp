# Adminmodul fejlesztése – SDK v1

Először `get_project_context`, `list_installed_modules`, majd `search_modules`. Használd újra a megfelelő publikált modult; részleges megfelelésnél konfigurálj vagy készíts projektlokális deklaratív override-ot. Új modul csak hiányzó adminfunkcióhoz szükséges. A külső AI készíti a definíciót, a CMS sem modellt, sem AI API-t nem hív.

## Minimális modul

```ts
import { defineModule } from "@evolving/sdk";
const manifest = defineModule({
  schemaVersion: 1,
  name: "Internal notice",
  slug: "internal-notice",
  version: "1.0.0",
  description: "A reusable internal administration notice.",
  type: "ADMIN",
  tags: ["admin", "notice"],
  capabilities: ["Display a configurable internal notice"],
  compatibility: { core: "^1.0.0" },
  dependencies: {},
  permissions: [],
  entrypoints: { admin: "admin/page.json" },
  adminPages: [
    { title: "Notice", path: "notice", component: "admin/page.json" },
  ],
  configurationSchema: {
    type: "object",
    additionalProperties: false,
    required: ["message"],
    properties: { message: { type: "string", minLength: 1, maxLength: 1000 } },
  },
  defaultConfiguration: { message: "Internal notice" },
  migrations: [],
  tests: ["tests/validation.json"],
});
```

A `{files: Record<relativePath, UTF8Source>}` csomag kötelező fájljai: `manifest.json`, `README.md`, admin JSON-belépési pont és legalább egy deklaratív JSON-teszt. Típusok: ADMIN, FEATURE, INTEGRATION. Legalább egy adminPages elem kötelező. Az ismeretlen manifestmezők hibát okoznak. `entrypoints.component`, COMPONENT, public:submit/publicCreate/publicDefaults, publikus API/route, oldal, SEO és tetszőleges script nem támogatott. A schemaVersion 1; új tartalomhoz új SemVer-verzió és checksum szükséges. A példák 2.0.0 verziója szándékosan nem írja felül a tárolt legacy 1.x forrást.

A JSON Schema-részhalmaz támogatja az object/string/number/integer/boolean/array típusokat, properties/required/items/enum/default/length/range/maxItems és email/uri mezőket. Az objektum zárt; nem deklarált mező elutasított. Nincs $ref, távoli séma, regex-végrehajtás, kifejezésnyelv vagy SQL. A default annotáció nem tölt rekurzívan értékeket: installkor defaultConfiguration + input összevonás történik, configure teljes konfigurációt cserél.

## Deklaratív adminnézet

```json
{
  "kind": "Card",
  "props": {},
  "children": [
    {
      "kind": "Heading",
      "props": { "text": "Internal notice" },
      "children": []
    },
    { "kind": "Text", "props": { "configKey": "message" }, "children": [] }
  ]
}
```

Építőelemek: Heading, Text, Card, Stack, Grid, Table, Form, Input, Select, Button, Stat, Chart, EmptyState. A props strict; nincs HTML/JavaScript/tetszőleges CSS. A configKey projektkonfigurációt olvas. Form collectiont és validált Input/Select mezőket használ, kizárólag hitelesített belső CRUD-hoz. Table collection + columns alapján kereshető/lapozható belső táblázatot jelenít meg. Chart collection + name szerint csoportosít; `aggregation: "sum"` és `valueField` numerikus összesítést kérhet. Stat ugyanezzel sum metrikát mutathat. A Chart és sum Stat maximum 100 betöltött rekord mintája, amit a UI jelez; teljes riporthoz előaggregált fejlesztői forrás kell. A Table/Stat/Chart `dataSource` mezővel fejlesztői adatforrást is olvashat; ez a táblázat read-only és maximum 100 rekord.

A modul adminPages listájából az enabled installhoz kötött navigáció automatikusan felépül. Telepítéskor az MCP az új `/modules/<installationId>?path=...` admin URL-eket adja vissza. Uninstall/disable után a menü eltűnik. A nézet-override csak már deklarált JSON-adminbelépési pontot cserélhet; manifestet, backend-sémát vagy tesztet nem.

## Izolált belső adatmodellek

```json
{
  "collections": {
    "tasks": {
      "schema": {
        "type": "object",
        "additionalProperties": false,
        "required": ["title", "status"],
        "properties": {
          "title": { "type": "string", "minLength": 1, "maxLength": 200 },
          "status": { "type": "string", "enum": ["open", "done"] }
        }
      },
      "searchable": ["title"]
    }
  }
}
```

A manifest `entrypoints.backend` mezője erre a JSON-ra mutat; adminolvasáshoz `data:read`, íráshoz `data:write` deklarált permission kell. Ezen felül mindig érvényesüljön a felhasználó/kapcsolat projektscope-ja. Az adat projekt/moduleSlug/collection szerint izolált, az ID-alapú CRUD is ellenőrzi a tulajdonlást. Uninstall nem töröl üzleti adatot. Sémafrissítés inkompatibilis rekordnál DATA_MIGRATION_REQUIRED hibával megáll; nincs automatikus SQL vagy adatvesztéses migráció.

Külső adatforrást vagy adaptert modul nem regisztrálhat. A fejlesztő előre provisionálja az engedélyezett projektet, mezőket, műveleteket és megbízható kódadaptert. A külső írás név szerint engedélyezett inputsémán, data:write-on és külön emberi approvalon keresztül történhet. Lásd ARCHITECTURE.md.

## Teszt, draft, publikálás

```json
[
  {
    "name": "Valid notice",
    "target": "configuration",
    "input": { "message": "Hello" },
    "valid": true
  },
  {
    "name": "Unknown field rejected",
    "target": "configuration",
    "input": { "secretField": true },
    "valid": false
  }
]
```

Collection-tesztnél `target: "collection"` és `collection` mező is kell. A CMS a schema-validáció eredményét hasonlítja az elvárt valid értékhez; JS/shell/SQL/backend/test scriptet nem futtat. A README írja le az adminfunkciót, konfigurációt, adatmodellt, függőségeket és a jelentési mintakorlátokat.

Maximum 100 fájl, 128 KiB/fájl és 2 MiB/csomag. Csak JSON és Markdown fogadható el. A helyi CLI symlinket nem követ; az MCP csak bounded fájltérképet fogad, host filesystem pathot nem. A `generate_module_draft` ellenőrzi a manifestet, kompatibilitást, deklarációkat, teszteket és függőségeket, majd izolált draftot tárol. A `validate_module` strukturált jelentést, a `preview_module` JSON-nézetfát és tervezett navigációt ad.

Az ismert titokminták szűrése mellett az emberi publikációs review kötelező: személyes adat, ügyféladat, valódi konfiguráció vagy titok nem kerülhet a közös könyvtárba. `prepare_module_publication` → registryPublisher jogosultságú ember adminreview-ja → `publish_module`. A jóváhagyás a pontos verzióhoz/checksumhoz, projekthez/felhasználóhoz/granthoz kötött szerverrekord; AI-boolean nem fogadható el. Publikálás nem telepítés: `prepare_module_installation` → külön emberi review → `install_module`.

A központi verzió immutable, a helyi konfiguráció és override soha nem kerül automatikusan vissza. Update/rollback ütközésnél át kell tekinteni az eredeti és lokális nézetet, ki kell menteni a szükséges változatot, majd explicit override-reset és új kompatibilis override szükséges. Futtatható kódhoz nincs biztonságos runtime; a korábbi `module:build` út is tiltott.


## Privát projekttelepítés (egyszerűsített MCP)
A `get_module_development_guide` a teljes formátumot és mintát adja. `generate_module_draft` után a `deploy_project_module` közvetlenül telepíti a validált modult a kapcsolathoz tartozó projektbe, nem publikálja a közös regiszterbe. Az eredeti rövid slug megtartásával és a SemVer növelésével új verzió telepíthető, a korábbi adatok megmaradnak. A `install_registry_module` közvetlenül telepít megosztott modult, a `change_project_module_version` frissít vagy visszaállít. A közös publikálás, adattörlés és külső adatforrás-írás emberi jóváhagyása változatlan. Az előző, jóváhagyásos telepítési eszközök kompatibilitás miatt megmaradtak.
