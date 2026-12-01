# Supabase Auth bekapcsolása

A CMS bejelentkezési űrlapja a Supabase Authban ellenőrzi az email/jelszó párost. A böngésző továbbra is HttpOnly, Secure, SameSite=Lax CMS-sessiont kap. A Supabase secret key kizárólag szerveroldali, nem kell hozzá publikus kulcs vagy újabb frontend env. Projektjogot és registry publisher státuszt a CMS kezel, soha nem `user_metadata` alapján.

## Egyszeri aktiválás a webes felületeken

1. **Az új kód deployja előtt** a Supabase SQL Editorában futtasd a [deploy/supabase-install.sql](../deploy/supabase-install.sql) teljes tartalmát. Ez a repository verziózott Prisma-migrációiból generált installer: üres adatbázisba létrehozza az összes CMS-táblát, meglévő Prisma-telepítésnél csak a hiányzó migrációkat alkalmazza. Ellenőrzi a checksumokat, tranzakcióban fut, nem resetel adatot és újrafuttatható. A Prisma historyt az eredeti migrációnevekkel és SHA-256 checksumokkal rögzíti, így a későbbi `pnpm db:migrate` is ugyanazt az állapotot látja. A bucket továbbra is a külön [storage SQL](../deploy/supabase-storage.sql) szerint készül.
2. Az új kódverzió kerüljön a Vercel-deployba.
3. Vercel → Project → Settings → Environment Variables, Production:

   ```env
   AUTH_PROVIDER=supabase
   CMS_BOOTSTRAP_ADMIN_EMAIL=AZ_ELSO_TULAJDONOS_EMAILJE
   ```

   A meglévő `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `PUBLIC_API_URL`, `ADMIN_ORIGIN` ugyanahhoz a projekthez és végleges domainhez tartozzon. Az első tulajdonos emailcímét csak a Vercelben add meg, ne hardcode-old a repositoryba. Az env-ek módosítása után **Redeploy** kell.
4. Supabase → Authentication → Providers: az Email provider legyen bekapcsolva, a minimum jelszóhossz legalább 14 karakter legyen. Kapcsold ki a nyilvános új regisztrációt, ha a szolgáltatás meghívásos.
5. Supabase → Authentication → Users → Add user → Create user: add meg a tulajdonos emailcímét és legalább 14 karakteres jelszavát, legyen email-confirmed / Auto Confirm User bekapcsolva. A jelszó ne kerüljön GitHubra vagy Vercel env-be.
6. A Vercel-oldalon jelentkezz be ezzel az emaillel és jelszóval. A CMS automatikusan összerendeli a fiókot és egyszer megadja a kijelölt tulajdonosnak a registry publisher jogosultságot. Hozz létre egy projektet; annak OWNER tagja leszel.
7. Sikeres első belépés után a bootstrap email-változó eltávolítható és új deploy készíthető. A DB-ben tárolt egyszeri receipt későbbi belépésnél sem adja vissza automatikusan az időközben elvett publisher jogot.

A Prisma-migráció megfelelője: `20261201120000_supabase_auth`. Ha SQL Editorban már lefutott, a későbbi `pnpm db:migrate` ugyanezt idempotensen újrafuttatja, és a Prisma saját migrációs előzményeibe rögzíti. Az installert a `pnpm db:sql-editor` generálja; a migrációs historyt ezen kívül ne módosítsd kézzel.

## Ügyfelek hozzáadása

1. Supabase Authentication → Users alatt hozd létre az ügyfél fiókját. Jelszavas **Create user** és email-confirmed fiók azonnal használható. Emailes meghíváshoz kövesd az alábbi redirect-beállítást.
2. Az ügyfél egyszer bejelentkezik a CMS-be. Ekkor létrejön a belső fiók, más ügyfelek projektjeihez semmilyen hozzáférést nem kap.
3. A tulajdonos a CMS-ben megnyitja **Projects → Details → Project access** panelt, megadja az ügyfél emailcímét és a szükséges VIEWER/EDITOR/ADMIN/OWNER szerepet.
4. Ugyanitt a hozzáférés módosítható vagy megszüntethető. Csak OWNER kezelhet OWNER/ADMIN szerepet; az utolsó OWNER nem távolítható el. A tagság megszüntetése az adott projekt OAuth-grantjeit is visszavonja.

A registry publisher jog központi publikálási jog, nem automatikus hozzáférés minden ügyfél projekthez. Egy már létező, régi CMS-fiókot az azonos, megerősített Supabase-emailhez kapcsolunk, a belső ID/tagságok/adatok megőrzésével. Egy már összekötött fiókot más Supabase user ID soha nem vehet át, még azonos emaillel sem.

## Meghívó és elfelejtett jelszó

Supabase → Authentication → URL Configuration:

- **Site URL:** `https://SAJAT_DOMAIN/auth/confirm` – a Dashboardból küldött meghívó ide térjen vissza.
- **Redirect URLs:** `https://SAJAT_DOMAIN/auth/confirm` – pontos HTTPS URL, wildcard nélkül.

A meghívott ügyfél a levélből megnyitja a jelszóbeállító oldalt, legalább 14 karakteres jelszót ad meg, és belép a CMS-be. A bejelentkezési űrlap **Forgot password?** gombja ugyanide küld vissza. A Supabase alapértelmezett `ConfirmationURL` sablonjait használd az implicit invite/recovery folyamathoz. PKCE/token_hash-alapú egyéni emailsablonhoz külön integráció kell; ne cseréld a linkformátumot ellenőrzés nélkül.

Éles ügyfélmeghíváshoz állíts be saját SMTP-szolgáltatót a Supabase-ben; ellenőrizd a feladó domaint, levélsablonokat és a kézbesítést. Az alap mail-szolgáltatás tesztelési korlátai nem elegendők általános ügyfélküldéshez.

A meghívó/recovery tokenek csak URL-fragmentben érkeznek, az oldal azonnal kitörli őket a címsorból; nem menti localStorage-ba vagy adatbázisba. A jelszómódosítás a Supabase user API-ján fut, annak jelszó- és reauthentication szabályait megtartva. A reset kérés nem jelzi, létezik-e az emailcím.

## Biztonság és korlátok

- Minden session- és MCP-ellenőrzés a Supabase Admin API-ból is visszaellenőrzi a kapcsolt felhasználó létezését, megerősítését és tiltását. Supabase-hiba esetén nincs fallback helyi jelszóra vagy cache-elt engedélyre.
- A CMS saját 8 órás, szerveroldalon visszavonható sessiont használ. Supabase-session kijelentkeztetése önmagában nem CMS-kijelentkeztetés; a CMS Sign out gombja a CMS-sessiont törli. Fiók törlése/tiltása vagy a CMS `disabled` flagje megszünteti a hozzáférést. Projektjogok minden kérésnél ellenőrzöttek.
- A Supabase-ben már ellenőrzött MFA-faktorral rendelkező fiókot a jelszavas bridge elutasítja; nem kerüli meg az MFA-t. A teljes MFA challenge felület további fejlesztés.
- `AUTH_PROVIDER=local` megőrzi a régi független adminbelépést. Supabase-hez már összekapcsolt fiókkal a local mód nem enged be, így nincs régi jelszavas megkerülés. Localra visszatéréskor a kapcsolt fiókok explicit operátori újraprovisionálást igényelnek.
- Az MCP saját OAuth discovery/PKCE/consent/approval folyamata változatlan. A CMS nem használ LLM API-t.

## Ellenőrzés

A kontrollált Supabase HTTP-teszt ellenőrzi a jelszavas SDK-hívást, a megerősített felhasználó-azonosságot, a tiltott/anonim/törölt/MFA-fiókok kizárását és a szolgáltatáshibák kezelését. Az izolált PostgreSQL E2E ellenőrzi a meglévő account kapcsolását, egyszeri bootstrapot, jogosultságkezelést, utolsó OWNER-védelmet és törölt/recreated identity elutasítását. A browser teszt a Project access panelt is végigjárja. Valódi Supabase Auth és SMTP/Vercel callback próba az aktiválás után szükséges.
