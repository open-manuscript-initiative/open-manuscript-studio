# A Stúdió szerzői aláírásai

Az aláírás egy rögzített kéziratrevízióhoz és az abban szereplő szerző ORCID-azonosítójához tartozik. A későbbi szerkesztések és a PDF-, DOCX- vagy JATS-kiadások külön ellenőrzést igényelnek. Az ORCID-kapcsolat egy fiók feletti rendelkezést igazol. A szolgáltatás nem ad minősített elektronikus aláírást vagy önmagában hosszú távú archiválási garanciát.

## Szerzői munkafolyamat

1. A Menü aláírási paneljén kapcsolja össze az ORCID-fiókot. Ugyanez az azonosító szerepeljen a kézirat szerzői között.
2. Válasszon egyedi, legalább 14 karakteres jelmondatot, majd regisztráljon kulcsot. A passkey használatához az eszköz felhasználó-ellenőrzést kér. A szerzői ML-DSA-65 kulcs titkosított kezdőértékét a böngésző helyben tárolja. A védelem PBKDF2-SHA-256 alapú kulcsszármaztatást használ 600 000 iterációval és véletlen sóval, majd AES-256-GCM titkosítást a kulcsazonosítóhoz kötve.
3. Rögzítse a függő szerkesztéseket. Adja meg a jelmondatot, írja alá a revíziót, majd **mentse a kéziratot**. A Stúdió szervere a rögzített állapotot és az aláírás bizonyítékait is megőrzi. Az időbélyegző csak a lenyomatot és az egyszer használatos kérés adatait kapja meg.
4. A jelmondat és a szerzői titkos kulcs nem kerül a dokumentumba vagy a szerverre. A passkey szinkronizálása önmagában nem viszi át a helyi ML-DSA-65 kulcsot. Böngészőváltás, adattörlés vagy elfelejtett jelmondat után új kulcsot kell regisztrálni. A helyi tárolás nem nyújt hardveres elkülönítést.
5. A **kulcscsere** a régi párral történő további aláírást leállítja. A korábbi bizonyítékok ellenőrizhetők maradnak. Kompromittálódáskor válassza a **visszavonást**. Ez a már lezárt kulcsokra is elérhető és végleges. Az érintett aláírásokat a friss megbízhatósági lista alapján visszavontként jelöljük az állított aláírási időtől függetlenül.

## Fájlok és ellenőrzés

Az `.omi.json` fájl felső szintű `publicationSignatures` mezője és a csomagolt `.omi` ellenőrzőösszeggel védett `manuscript/history.json` bejegyzése hordozza a bizonyítékokat. Az aláírások kívül maradnak a revízió lenyomatán. A Stúdió legfeljebb 128 bejegyzést fogad el, egyenként 128 KiB, összesen 4 MiB mérethatárral. A fájlban lévő lista elsőbbséget élvez a régi helyi gyorsítótárral szemben.

Megnyitáskor a Stúdió helyben ellenőrzi a revíziót, az ORCID-kötést, a WebAuthn-bizonyítékot és a kibocsátó igazolását. A `0.3.0` aláírási formátumban a szerző ES256 és ML-DSA-65, a kibocsátó Ed25519 és ML-DSA-65 aláírása egyaránt kötelező. A `0.2.0` bizonyítékok klasszikus ellenőrzése megmarad. A hiányos vagy nem támogatott formátum nem kaphat megbízható minősítést. Az aláírások teljes eltávolítása önmagában nem észlelhető a megmaradt kéziratból.

A kliens a beállított Stúdió `GET /api/signatures/trust` végpontjáról kéri az aktív, lezárt és visszavont kibocsátói kulcsok lenyomatát és a visszavont szerzői azonosítók SHA-256 lenyomatát. A dokumentumban szereplő címre nem küld kérést. A helyileg érvényes idegen aláírásnál vagy elérhetetlen szervernél a kibocsátó bizalma nem igazolt. Az aláírási panelen indítható újraellenőrzés. Az időbélyeg külön eredményt kap. A kézi ellenőrzés csak a bizonyíték lenyomatát és az RFC 3161 választ küldi a Stúdió szerverének.

## Telepítés és kibocsátói kulcsok

Készítsen biztonsági mentést az alkalmazás adatbázisáról és elkülönítve az `INTEGRATION_MASTER_KEY` értékéről. A szerver szokásos `npm run prisma:migrate:deploy` lépése alkalmazza a `20261231210000_hybrid_publication_signatures` migrációt. A régi kibocsátói kulcsok lezárulnak. Az első kulcslekérés létrehozza az új párt. Frissítse együtt a klienst és az API-t, majd a szerzők regisztráljanak hibrid kulcsot. Az eredeti `FRONTEND_ORIGIN` megőrzése fontos az eredet és a WebAuthn RP ID ellenőrzéséhez.

Az üzemeltető a szerver könyvtárában, a telepítés saját környezetében futtathatja a következő parancsokat. Az első parancs a nyilvános aktív kulcsazonosítót és a lenyomatot írja ki. A második és harmadik parancs külön művelet. A helyőrző helyére a kiválasztott kulcs azonosítóját írja.

```sh
node dist/cli/signatureIssuer.js show
node dist/cli/signatureIssuer.js rotate ACTIVE_KEY_ID
node dist/cli/signatureIssuer.js revoke COMPROMISED_KEY_ID
```

Normál csere után a következő aláíráskor a szerver újra igazolja az azonos ORCID-fiók aktív szerzői kulcsát. Visszavont kibocsátó igazolása alapján nem ad ki új igazolást. Ilyenkor regisztráljon új szerzői kulcsot. Ha csere vagy visszavonás szakította meg a műveletet, frissítse a listát és indítsa újra az aláírást.

## Független időbélyeg

Alapállapotban nincs külső szolgáltató. A saját szerver órája szerinti aláírási idő és az igazolt időbélyeg külön jelenik meg. Az API-konténer tartalmazza az OpenSSL programot. Az alábbi példa helyőrző címet használ. A szolgáltató hitelesítőihez dedikált, ellenőrzött PEM tanúsítványtárat csatoljon csak olvasható módon az API-konténerhez.

```dotenv
OMI_TSA_REQUIRED=true
OMI_TSA_URL=https://tsa.example.invalid/rfc3161
OMI_TSA_CA_FILE=/etc/omi/tsa-ca.pem
```

A `deployment/.env` beállításokhoz használható Compose-kiegészítés a `deployment` könyvtárban.

```yaml
services:
  api:
    volumes:
      - ./tsa-ca.pem:/etc/omi/tsa-ca.pem:ro
```

A HTTPS-cím megadása kötelezővé teszi az időbélyeget. Az `OMI_TSA_REQUIRED=true` hiányzó cím esetén is megakadályozza az időbélyeg nélküli aláírást. A szerver a kanonikus `{payload, evidence, issuerAttestation}` SHA-256 lenyomatára kér időbélyeget. Az OpenSSL ellenőrzi a tanúsítványláncot, az időbélyegzési rendeltetést, az aláírást, a lenyomatot és kiadáskor a kérés egyszeri azonosítóját. Hiba esetén nem ment aláírást. A korábbi időbélyegek ellenőrzéséhez a kapcsolódó hitelesítőket meg kell őrizni. A szolgáltatás nem végez automatikus archív megújítást vagy online tanúsítvány-visszavonási ellenőrzést.

## Regressziós próbák

A kliens és a szerver függőségeinek telepítése és a Prisma-kliensek generálása után a projekt gyökeréből futtathatók. A böngészős próbához Playwright Chromium, OpenSSL és saját tesztadatbázis szükséges. Az `OMI_TEST_SIGNATURE_DATABASE_URL` kizárólag erre kijelölt PostgreSQL-adatbázisra mutasson. A teszt ideiglenes sémát hoz létre, és azt a végén eltávolítja. A helyi Chromium elérési útja az `OMI_TEST_CHROMIUM` változóval adható meg.

```sh
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/publication-signature-verification.test.ts
npm --prefix server run test:signatures
npm --prefix server run test:signatures:integration
```
