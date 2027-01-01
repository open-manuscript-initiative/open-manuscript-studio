# A Stúdió szerzői aláírásai

Az aláírás egy rögzített kéziratrevízióhoz és az abban szereplő szerző ORCID-azonosítójához tartozik. A későbbi szerkesztések és a PDF-, DOCX- vagy JATS-kiadások külön ellenőrzést igényelnek. Az ORCID-kapcsolat egy fiók feletti rendelkezést igazol. A szolgáltatás nem ad minősített elektronikus aláírást vagy önmagában hosszú távú archiválási garanciát.

## Szerzői munkafolyamat

1. A Menü aláírási paneljén kapcsolja össze az ORCID-fiókot. Ugyanez az azonosító szerepeljen a kézirat szerzői között.
2. Válasszon egyedi, legalább 14 karakteres jelmondatot, majd regisztráljon kulcsot. A passkey használatához az eszköz felhasználó-ellenőrzést kér. A szerzői ML-DSA-65 kulcs titkosított kezdőértékét a böngésző helyben tárolja. A védelem PBKDF2-SHA-256 alapú kulcsszármaztatást használ 600 000 iterációval és véletlen sóval, majd AES-256-GCM titkosítást a kulcsazonosítóhoz kötve.
3. Rögzítse a függő szerkesztéseket. Adja meg a jelmondatot, írja alá a revíziót, majd **mentse a kéziratot**. A Stúdió szervere a rögzített állapotot és az aláírás bizonyítékait is megőrzi. Az időbélyegző csak a lenyomatot és az egyszer használatos kérés adatait kapja meg.
4. A jelmondat és a szerzői titkos kulcs nem kerül a dokumentumba vagy a szerverre. A passkey szinkronizálása önmagában nem viszi át a helyi ML-DSA-65 kulcsot. Böngészőváltás, adattörlés vagy elfelejtett jelmondat után új kulcsot kell regisztrálni. A helyi tárolás nem nyújt hardveres elkülönítést.
5. A **kulcscsere** a régi párral történő további aláírást leállítja. A korábbi bizonyítékok ellenőrizhetők maradnak. Kompromittálódáskor válassza a **visszavonást**. Ez a már lezárt kulcsokra is elérhető és végleges. Az érintett aláírásokat a friss megbízhatósági lista alapján visszavontként jelöljük az állított aláírási időtől függetlenül.

## Fájlok és ellenőrzés

Az `.omi.json` fájl felső szintű `publicationSignatures` mezője és a csomagolt `.omi` ellenőrzőösszeggel védett `manuscript/history.json` bejegyzése hordozza a bizonyítékokat. Az aláírások kívül maradnak a revízió lenyomatán. A Stúdió legfeljebb 128 bejegyzést fogad el, aláírásonként 128 KiB alapbizonyítékkal. A kiegészítő bizonyítékokkal együtt a teljes lista legfeljebb 4 MiB lehet. A fájlban lévő lista elsőbbséget élvez a régi helyi gyorsítótárral szemben.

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

A HTTPS-cím megadása kötelezővé teszi az időbélyeget. Az `OMI_TSA_REQUIRED=true` hiányzó cím esetén is megakadályozza az időbélyeg nélküli aláírást. A szerver a kanonikus `{payload, evidence, issuerAttestation}` SHA-256 lenyomatára kér időbélyeget. Az OpenSSL ellenőrzi a tanúsítványláncot, az időbélyegzési rendeltetést, az aláírást, a lenyomatot és kiadáskor a kérés egyszeri azonosítóját. Hiba esetén nem ment aláírást. A korábbi időbélyegek ellenőrzéséhez a kapcsolódó hitelesítőket meg kell őrizni. Az időbélyeg ellenőrzése nem tartalmaz online tanúsítvány-visszavonási vizsgálatot.

## Archív időbélyegek megújítása

A `20261231225000_signature_preservation` migráció az alkalmazás adatbázisában az eredeti aláírás mellett tárolja az archív láncot és a különálló szolgáltatói aláírást. Az eredeti revízió, a szerzői aláírás és a kibocsátó igazolása változatlan marad.

1. Az eredeti szerző jelentkezzen be ugyanazzal a kapcsolt ORCID-fiókkal a kiállító Stúdióban. A Menü aláírási paneljén nyissa ki az **Archiválás és külső aláírás** részt az érintett hibrid aláírásnál.
2. Ha van frissebb szerverpéldány, válassza az **Újabb bizonyítékok lekérése** műveletet. A kliens csak a meglevő lánc folytatását fogadja el. Párhuzamos frissítésnél az elavult írás leáll.
3. Beállított időbélyegzővel kérjen új archív időbélyeget, majd mentse a kéziratot. Az eredeti időbélyeg hiányában az első archív időbélyeg az attól kezdődő megőrzést igazolja. A korábbi aláírási időt nem igazolja visszamenőleg.
4. Az **Archív lánc ellenőrzése** a helyi Stúdió szerverének küldi a lenyomatokat és a lánc időbélyegeit. Nincs szükség a kiállító adatbázisára. Az ellenőrzést a legújabb időbélyeggel kezdi, a korábbi tanúsítványláncokat a már ellenőrzött következő időbélyeg időpontjára vizsgálja. A hitelesítői tanúsítványtárat továbbra is az üzemeltető biztosítja.
5. A következő megújítást még a legutóbbi időbélyeg tanúsítványának lejárata előtt végezze el. Őrizze meg a korábbi, ellenőrzött fájlokat és a hitelesítőket. Alapértelmezés szerint a megújítást a szerző indítja. Az alábbi beállítással aláírásonként automatikus megújítás kérhető. A Stúdió legfeljebb 24 megújítást és 512 KiB méretű láncot kezel aláírásonként.

Az `OMI-ARCHIVE-1` a Stúdió saját hordozható formátuma. A SHA-256 lenyomat bemenete az alábbi hét UTF-8 mező egy-egy LF karakterrel elválasztva, záró LF nélkül.

1. `OMI-ARCHIVE-1`
2. A revízió lenyomata
3. Az eredeti szerzői bizonyíték RFC 3161-hez használt lenyomata
4. Az eredeti időbélyeg base64url válasza, ennek hiányában üres mező
5. A megújítás sorszáma nullától, tízes számrendszerben
6. Az előző megújítás base64url válaszszövegének SHA-256 lenyomata, az elsőnél üres mező
7. A csatolt CAdES bináris állomány SHA-256 lenyomata, csatolás előtt üres mező

A lenyomatok kisbetűs hexadecimális szövegek. A lánc az aláírás `archive` mezőjében található. Az utolsó elemek eltávolítása csak egy frissebb példánnyal összevetve ismerhető fel. A formátum nem RFC 4998 szerinti ASN.1 EvidenceRecord. A szolgáltatás nem tárol teljes történeti OCSP-, CRL- vagy bizalmi listaállapotot.

## Automatikus megújítás

A `20261231233500_archive_renewal_schedule` migráció ütemezési mezőket ad a szerver bizonyítéktáblájához. Minden régi és új aláírás kézi módban indul. A megújításra adott engedély csak a kiállító szerveren érvényes, a fájllal nem vihető át.

### Beállítás az üzemeltetőnek

1. Ellenőrizze a szolgáltató díjazását, a HTTPS-címet és a hitelesítői tanúsítványtárat. Futtasson sikeres kézi próbát tesztkörnyezetben.
2. Alkalmazza a migrációt. Az API összes példányán ugyanazt a konfigurációt használja. Az `OMI_TSA_CA_FILE` és a választott végpont (`OMI_ARCHIVE_TSA_URL` vagy `OMI_TSA_URL`) mellett az `OMI_ARCHIVE_AUTO_RENEW=true` beállítás és az API újraindítása engedélyezi a háttérfeldolgozást. Külön cron-feladat nem szükséges.
3. Az első ellenőrzés az indulás után 15 másodperccel történik. Egy szerverpéldány legfeljebb tíz esedékes aláírást dolgoz fel körönként, egymás után. A következő kör az előző befejezésétől számítva öt perc múlva indul. A szerver leállása alatt esedékessé vált tételek újraindítás után sorra kerülnek.
4. Az `OMI_ARCHIVE_AUTO_RENEW=false` beállítás és az összes API-példány újraindítása szünetelteti a feldolgozást. Ezzel az előzőleg adott szerzői engedélyek megmaradnak. Újbóli bekapcsoláskor a korábban engedélyezett, esedékes tételek feldolgozása folytatódik.

### Használat a szerzőnek

Az **Archiválás és külső aláírás** panelen válassza az **Automatikus megújítás bekapcsolása** gombot, majd erősítse meg a kérést. Az engedély csak a kiválasztott aláíráshoz tartozik. A szerver a böngésző bezárása után is működik. Új szerzői aláírás nem készül, a szerző jelmondata és magánkulcsa nem szükséges. Az időbélyegző minden kérésért díjat számíthat fel.

A legutóbbi igazolt időbélyegtől számított 365. nap és az azt kiállító tanúsítvány lejárata előtti 30. nap közül a korábbi időpont az esedékesség. Időbélyeg nélküli aláírás vagy újonnan csatolt, még le nem fedett CAdES esetén a következő körben kérhető az első megújítás. A kézi megújítás is újraszámítja az ütemezést. A lejárati dátum az időbélyeg aláírójának tanúsítványára vonatkozik. A köztes és gyökértanúsítványokat az üzemeltetőnek külön kell figyelnie.

Az **Újabb bizonyítékok lekérése** után ellenőrizze az archív láncot és mentse a kéziratot. Az automatikus frissítés a szerver bizonyítéktárát érinti. A már letöltött vagy másnak átadott fájlok változatlanok maradnak.

Az **Automatikus megújítás leállítása** korábbi fájlpéldányból is használható. A már elküldött kérésnek lehet díja. A leállítás után beérkező válasz nem írhatja át a láncot.

### Megújított időbélyegek átadása egy másik példányhoz

Ha a szerkesztőnél már megvan az aláírt kézirat, elég átadni az új időbélyegeket tartalmazó `.omi-archive.json` fájlt. A frissítés egyetlen, már létező hibrid aláíráshoz tartozik. Korábbi revízióhoz is használható, ha a fogadó példány megőrizte az aláírt revíziót és az aláírást.

1. A szerző a **Menü → Aláírások → Archiválás és külső aláírás** részben válassza az **Újabb bizonyítékok lekérése** gombot. A Stúdió ellenőrzi a szerverről érkező hosszabb láncot, mielőtt átveszi. Mentse a saját kéziratát.
2. Az **Archív időbélyegek átadása** részben válassza az **Időbélyeg-frissítés ellenőrzése és mentése** gombot. Ez a megnyitott példány ellenőrzött láncát menti külön fájlba. Küldje el a fájlt a szerkesztőnek megbízható csatornán.
3. A szerkesztő ugyanazon aláírásnál válassza az **Időbélyeg-frissítés ellenőrzése fájlból** lehetőséget. A fogadáshoz nincs szükség a szerző bejelentkezésére. A beállított Stúdió-szervernek elérhetőnek kell lennie, és az `OMI_TSA_CA_FILE` tárnak tartalmaznia kell a szükséges hitelesítőket. Az ellenőrzés a lenyomatokat és az időbélyegeket küldi a szervernek. Új időbélyeget nem igényel.
4. Ellenőrizze a küldő személyét, a régi és új darabszámot és az utolsó igazolt időpontot. Az **Alkalmazás erre a példányra** gombbal fogadja el a frissítést, majd mentse a kéziratot `.omi` vagy `.omi.json` formátumban. A **Mégse** változatlanul hagyja a kéziratot.

Az átadás kizárólag az archív láncot bővíti. Azonos, rövidebb, eltérő előzményű vagy nem ellenőrizhető lánc esetén a frissítés leáll. Ha egy időbélyeg különálló CAdES-aláírást is lefed, ugyanaz a CAdES már legyen a fogadó példányban. Ilyenkor egy régebbi, még CAdES nélküli példány helyett kérje el a szerzőtől a CAdES-t is tartalmazó kéziratot. Az időbélyeg ellenőrzése önmagában nem igazolja a fájl küldőjét, a kibocsátó megbízhatóságát, a kulcs jelenlegi állapotát vagy a CAdES minősítését. A szerveren tárolt lánc és a megújítási engedély változatlan marad.

A fájl a Stúdió tömör, rendezett kulcsú, UTF-8 kódolású kanonikus JSON-formátumát használja. A négy mező a `model` (`OMI-ARCHIVE-UPDATE`), a `version` (`1.0` szövegként), a `target` (az eredeti `OMI-QES-1` igazolás bájtjainak SHA-256 lenyomata kisbetűs hexadecimális alakban) és a `chain` (a teljes `archive` tömb). A célazonosító az egyeztetést segíti. A Stúdió külön ellenőrzi a teljes időbélyegláncot a fogadó aláírás alapján. A fájl nem tartalmaz kéziratszöveget, szerzői fiókadatokat, különálló aláírást vagy mentett ellenőrzési eredményt. A lenyomatok alapján az azonos aláíráshoz tartozó frissítések összekapcsolhatók.

### Hibák és felügyelet

A feldolgozó a mentett aláírásból számítja a lenyomatot. Újból ellenőrzi a fiók aktív állapotát, az ORCID-kapcsolatot, a szerzői és kibocsátói kulcs visszavonását. A munka foglalása 15 perc után lejár. Párhuzamos feldolgozáskor a régi foglalás eredménye nem írhatja felül az újabbat. Ha a szolgáltató már megkapta a kérést, de a szerver mentés előtt leállt, az ismétlés újabb díjjal járhat.

| Állapot | Teendő |
|---|---|
| `retry` | Sikertelen időbélyegzés után a rendszer 1, 6, majd 24 óra várakozással próbálkozik újra. |
| `short` | Az új időbélyeg tanúsítványa is 30 napon belül lejár. Ellenőrizze a szolgáltatót, majd kérjen kézi megújítást az új tanúsítvánnyal. |
| `expiry` | Az időbélyegző tanúsítványának lejárata nem állapítható meg. Ellenőrizze a szolgáltató válaszát és az OpenSSL-telepítést. |
| `authorization` | Ellenőrizze a fiókot, az ORCID-kapcsolatot és a kulcsok állapotát. A visszavont kulcsokkal készült aláírásokat a rendszer nem újítja meg. |
| `capacity` | A lánc elérte a megújítási korlátot. Őrizze meg a teljes bizonyítékot. |
| `failed` | A próbálkozások elfogytak vagy a bizonyíték ellenőrzése sikertelen volt. Vizsgálja meg a láncot és a szolgáltatást. |

A `retry` kivételével ezek az állapotok szüneteltetik az újabb automatikus kéréseket. A hiba megszüntetése után a szerző kézzel megújíthatja a láncot vagy újra engedélyezheti az ütemezést. A szerver összesített darabszámokat naplóz. Az üzemeltető személyes adatok nélkül is áttekintheti az ütemezést az alkalmazás adatbázisában.

```sql
SELECT coalesce(renew_issue, 'scheduled') AS status, count(*) AS signatures,
       min(renew_next_at) AS next_request, min(renew_expires_at) AS first_expiry
FROM publication_signature_evidence
WHERE auto_renew
GROUP BY renew_issue;
```

## Külső minősített aláírás

A szolgáltatói kapcsolat fájlátadással működik. A minősítést külön, a Stúdió üzemeltetője által felügyelt EU DSS kompatibilis ellenőrző szolgáltatás vizsgálja. A szolgáltatói belépés, az aláírás jóváhagyása és a magánkulcs kezelése a szolgáltatónál marad. A Stúdió nem indít önállóan fizetős aláírást.

```dotenv
OMI_QES_PORTAL_URL=https://sign.example.invalid/portal
OMI_QES_DSS_URL=https://validator.example.invalid/services/rest/validation/validateSignature
```

Ezek helyőrzők. Mindkét cím önállóan beállítható. Csak előre beállított HTTPS-cím használható, felhasználónév, jelszó, lekérdezési paraméter és töredékazonosító nélkül. A validátor megbízhatóságáért, az uniós bizalmi listák frissítéséért, a visszavonás ellenőrzéséért, a hálózati elkülönítésért és az adatkezelésért az üzemeltető felel. Ne küldjön éles adatot nyilvános demóba.

1. Töltse le az aláírandó `.txt` igazolást. Az `OMI-QES-1` rögzíti a revízió, az aláírási bizonyíték és az esetleges eredeti időbélyeg lenyomatát. A dokumentum szövege nem kerül bele.
2. Nyissa meg a szolgáltató portálját. Válasszon különálló, egyetlen aláíróval készült, DER kódolású CAdES-aláírást. Az igazolást bájtonként változatlanul kell aláírni. A szolgáltató minősített aláírása erre az igazolásra vonatkozik. A PDF és a teljes OMI-csomag külön állomány.
3. Csatolja a legfeljebb 96 KiB méretű `.p7s` fájlt. Jóváhagyás után az OpenSSL helyben ellenőrzi a kötést. A konfigurált DSS szerver az igazolást és a tanúsítványt is tartalmazó CAdES-állományt kapja meg. Csak egyetlen, érvényes, `TOTAL_PASSED` és `QESIG` vagy `QESig` minősítésű CAdES Baseline aláírás csatolható. A nem egyértelmű eredmény elutasítást jelent.
4. Mentse a kéziratot. Az aláírás `qualifiedCades` mezője az eredeti DER állomány base64url kódolását tartalmazza. Újabb archív időbélyeg kérésekor ez a bizonyíték is bekerül a láncba. A korábbi megújítások változatlanok maradnak.
5. Újranyitáskor a minősítés külön, bejelentkezve ellenőrizhető. A fájlban tárolt állítás önmagában nem igazolja a minősítést. Az igazolt név és a tanúsítvány lenyomata külön jelenik meg. A tanúsítvány alanyának és az ORCID-fiók tulajdonosának azonosságát az olvasónak külön kell megítélnie.

Az ellenőrző interfész a DSS REST `validateSignature` műveletének `signedDocument` és `originalDocuments` mezőit használja. A támogatott válasz a `simpleReport.signatureOrTimestampOrEvidenceRecord` tömbben tartalmazza az egyetlen aláírás `indication`, `signatureFormat`, `signedBy` és `signatureLevel.value` értékeit. A bevezetés előtt saját tesztkörnyezetben ellenőrizze a szolgáltató kimenetét és a DSS-példány válaszformátumát.

## Szolgáltatói elfogadás

Az alábbi parancsok a lefordított API könyvtárából futtathatók. A parancssori eszköz a folyamat környezeti változóit olvassa. A Stúdió adatbázisához nem csatlakozik, szerzői kulcsot nem hoz létre, és nem engedélyezi a megújítást. Elsőként elkülönített tesztkörnyezetet használjon. A működő API-n az `OMI_TSA_URL` puszta beállítása is kötelezővé teszi az időbélyegzést.

### Helyi beállítások ellenőrzése

```sh
node dist/cli/signatureAcceptance.js check
node dist/cli/signatureAcceptance.js check tsa
node dist/cli/signatureAcceptance.js check qes
```

Ezek a parancsok nem indítanak külső kérést. Az első a beállított funkciókat vizsgálja. Kikapcsolt külső szolgáltatások mellett is sikerülhet. A második megköveteli a TSA-címet és a hitelesítőket, a harmadik a DSS-címet. A portál opcionális. A parancs ellenőrzi az érintett OpenSSL-műveletek elérhetőségét, a beállított címek formátumát és a kapcsolók értékeit. A legfeljebb 4 MiB méretű PEM-tárban legalább egy jelenleg érvényes CA-tanúsítvány szükséges, magánkulcs ne legyen benne. A konkrét szolgáltatói láncot csak az időbélyegpróba ellenőrzi.

### 1. Időbélyeg és megújítás

A szolgáltató díjazásának ellenőrzése után az alábbi kapcsolóval legfeljebb két, esetleg díjköteles kérést engedélyez. Az első véletlen próbalenyomatra kér időbélyeget, a második az első bizonyítékot is lefedő archív időbélyeget kér. Nincs automatikus ismétlés.

```sh
node dist/cli/signatureAcceptance.js tsa --allow-two-requests
```

Siker esetén a jelentésben mindkét igazolt időpont, a legújabb időbélyegző tanúsítványának lejárata és a számított következő megújítás szerepel. Az `original` vagy `renewal` jelöli, melyik lépés állt le. A `short` a túl közeli lejáratot, az `expiry` az ismeretlen lejáratot jelzi. Ilyenkor az automatikus ütemezés elfogadási próbája sikertelen, akkor is, ha az időbélyegek ellenőrizhetők.

### 2. Különálló aláírás és minősítés

Készítsen új, üres munkakönyvtárban egy mesterséges igazolást. A példában a `mktemp` az API könyvtárán kívül hozza létre a könyvtárat.

```sh
trial=$(mktemp -d)
node dist/cli/signatureAcceptance.js receipt > "$trial/test.txt"
```

A kiválasztott szolgáltató jóváhagyott próbafiókjával írja alá a változatlan `test.txt` fájlt. Egyetlen aláíróval készült, különálló DER CAdES-aláírást mentsen a fájl mellé `test.p7s` néven. Ellenőrizze a szolgáltatói feltételeket és a DSS-példány adatkezelését. A következő kapcsoló engedélyezi a tesztigazolás és a tanúsítványt is tartalmazó aláírás elküldését a beállított DSS-nek.

```sh
node dist/cli/signatureAcceptance.js qes --allow-validation "$trial/test.txt" "$trial/test.p7s"
```

Az eszköz csak a próbához képzett lenyomatpárral rendelkező igazolást fogadja el. A `receipt`, `signature-file` vagy `binding` hibánál még nem történt küldés. A `validation` szakaszban a DSS elérhetőségét, a válasz formátumát, a bizalmi listát és a minősítést kell ellenőrizni. Csak a Stúdióban is elfogadott minősített eredmény ad sikeres próbát. A sikeres jelentésben az igazolás SHA-256 lenyomata és a minősítés szerepel. Az aláíró nevét és a tanúsítványt az eszköz nem naplózza.

### Eredmények rögzítése

A `receipt` pontos fájltartalmat ír ki. A többi parancs JSON-jelentést ad. A `configuration-only` helyi vizsgálatot, a `passed` a kiválasztott szolgáltatói próba sikerét jelenti. Mindkettő kilépési kódja 0. A `blocked` beállítási hibát, a `failed` sikertelen próbát jelent, kilépési kódjuk 1. A `usage` hibás parancsot jelez 2-es kóddal. Az elfogadáshoz őrizze meg a két külön `passed` jelentést az alkalmazás verziójával és a tesztkörnyezet azonosítójával együtt. Az eredmény az adott beállításra és időpontra érvényes. A jelentés önmagában nem minősített tanúsítvány vagy archiválási garancia.

## Regressziós próbák

A kliens és a szerver függőségeinek telepítése és a Prisma-kliensek generálása után a projekt gyökeréből futtathatók. A böngészős próbához Playwright Chromium, OpenSSL és saját tesztadatbázis szükséges. Az `OMI_TEST_SIGNATURE_DATABASE_URL` kizárólag erre kijelölt PostgreSQL-adatbázisra mutasson. A teszt ideiglenes sémát hoz létre, és azt a végén eltávolítja. A helyi Chromium elérési útja az `OMI_TEST_CHROMIUM` változóval adható meg.

```sh
node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/publication-signature-verification.test.ts
npm --prefix server run test:signatures
npm --prefix server run test:signatures:integration
```

## Publikációs életciklus

A Stúdió alapbeállításával a szerző a megjelenésig és utána is szolgáltatói díj nélkül írhat alá. Ehhez az `OMI_TSA_REQUIRED=false` mellett az `OMI_TSA_URL` és az `OMI_ARCHIVE_TSA_URL` is üres, az `OMI_ARCHIVE_AUTO_RENEW`, az `OMI_INSTITUTIONAL_RENEWAL` és az `OMI_PUBLICATION_CHECKS` pedig `false`. A már beállított `OMI_TSA_URL` továbbra is minden új aláíráskor kötelező időbélyeget jelent. A megjelenés egy korábbi kérés díját nem törli. A beállításokat a szerver könyvtárában a `node dist/cli/signatureAcceptance.js check` paranccsal lehet külső kérés nélkül ellenőrizni.

### Telepítés és visszaállítás

A #1694-ről frissítve a hibrid aláírás, az archiválás, az ütemezés, majd a `20270101013000_publication_signature_lifecycle` migráció szükséges az új API-hoz. A telepítő a négy SQL-fájlt pontos Git-tartalomazonosító alapján ellenőrzi. Az átállás előtt szükséges a Studio és az Identity adatbázis ellenőrzött mentése és a korábbi futtatókörnyezet mentése. Külön őrizze meg a titkosítási kulcsot. Az első migráció lezárja a régi kibocsátói kulcsokat, a nyilvános részüket megtartja. A szerzőknek új hibrid kulcsot kell regisztrálniuk. Az alkalmazáskód visszaállítása az adatbázis-módosításokat és a kulcsok lezárását nem vonja vissza. Visszaállítás esetén az új aláírások használata előtt ellenőrizze a kiadói kulcsokat és a hibrid API verzióját.

### Személyes időbélyeg és intézményi megőrzés

* A saját szolgáltatóhoz az üzemeltetőnek a megbízható kiadói láncot az `OMI_TSA_CA_FILE` fájlban kell megadnia. A szerző az **Archiválás és külső aláírás** panelről letöltheti a `.tsq` fájlt. Ezt saját szerződése szerint, közvetlenül küldheti el a szolgáltatónak. A kérés lenyomatot és egyszer használatos azonosítót tartalmaz. A szolgáltató díjat kérhet. A Stúdióba csak a legutóbbi kéréshez tartozó, legfeljebb 48 KiB-os `.tsr` válasz kerül vissza. A Stúdió ellenőrzi a választ, és hozzáfűzi az archív lánchoz. A belépési adatok a szerzőnél maradnak. A saját különálló CAdES-aláíráshoz a fenti `.p7s` eljárás használható.
* Csak megújításra az `OMI_ARCHIVE_TSA_URL` és az `OMI_TSA_CA_FILE` állítható be. Az első aláírás ekkor ingyenes marad. Ez az üzemmód kizárja a kötelező kezdeti időbélyegzést. A kézi kérés megerősítést, az automatikus megújítás külön üzemeltetői engedélyt és szerzői hozzájárulást igényel.
* A megjelenés igazolásakor a normál automatikus megújítás leáll, és új kézi szerveres megújítás sem indítható. A már elküldött kérésnek lehet díja, de a késői válasz a lezárt láncot nem módosíthatja. A személyes fájlcsere tovább használható. Kapcsolat vagy állapotellenőrzés hiányában a Stúdió nem értesül a megjelenésről. Ilyenkor a szerző kézzel állíthatja le a megújítást.
* Intézményi folytatáshoz működő időbélyegzés, `DEPLOYMENT_MODE=institutional`, `OMI_ARCHIVE_AUTO_RENEW=true` és `OMI_INSTITUTIONAL_RENEWAL=true` szükséges. A szerző a normál ütemezés leállítása után aláírásonként külön engedélyezheti és leállíthatja a díjköteles intézményi megújítást. Ez az engedély a megjelenés és az archívumi átvétel után is érvényes.

### Összekapcsolás az OJS vagy az OMP rekordjával

A szerző letölti az aláírás `.reference.json` hivatkozását a panelről. A megbízható kiadói üzemeltető ellenőrzi, hogy a végleges PDF vagy HTML valóban ehhez a revízióhoz és PKP-rekordhoz tartozik-e. A szerzősort, az ORCID-okat, a nyilvános címet, a DOI-t és az ARK-ot is a kiadó ellenőrzi. Ezeket a munkafolyamat-lekérdezés nem igazolja. A kiadó a teljes letöltött objektumot a `reference` mezőbe másolja, és elkészíti a következő szerkezetű, legfeljebb 64 KiB-os `manifest.json` fájlt. A helyőrzőket cserélje ki.

```json
{
  "reference": {
    "signatureId": "<UUID>", "manuscriptId": "<kézirat>", "revisionId": "<revízió>",
    "revisionDigest": "<SHA-256>", "signingReceiptDigest": "<SHA-256>"
  },
  "operatorId": "<a mentett kapcsolat tulajdonosának UUID-je>",
  "connectionId": "<kapcsolat UUID-je>", "provider": "ojs",
  "baseUrl": "https://journal.example.org/index.php/e",
  "submissionId": 31, "publicationId": 51, "locale": "hu",
  "publicUrl": "https://journal.example.org/index.php/e/article/view/31",
  "authors": [{"name": "Ada Test", "orcid": "0000-0002-1825-0097"}],
  "doi": "10.1234/fixture", "ark": "ark:/12345/fixture",
  "artifacts": {"pdf": "<a végleges PDF 64 kisbetűs hexadecimális SHA-256 karaktere>"}
}
```

A `provider` értéke `ojs` vagy `omp`. Az azonosító nélküli opcionális mezőket hagyja el. Az aláíró ORCID-ja szerepeljen a szerzők között. A két HTTPS-cím eredete egyezzen, felhasználónév, jelszó, lekérdezés és töredék nélkül. A szerver könyvtárából a következő példa csak a PDF-et rendeli hozzá az aláíráshoz. A hiányzó fájlt kötőjel jelzi. Ha a HTML is rendelkezésre áll, vegye fel az `artifacts.html` lenyomatot, majd a kötőjel helyére írja a fájl útvonalát.

```sh
sha256sum final.pdf
node dist/cli/publicationLifecycle.js bind manifest.json final.pdf -
node dist/cli/publicationLifecycle.js check
```

A `bind` helyben újraszámítja a fájlok lenyomatát, és ellenőrzi az aláírás hivatkozását. A `check` legfeljebb tíz esedékes rekordot kérdez le a mentett személyes szerkesztői kapcsolattal, kizárólag olvasásra (`editor.workflow.read`). Nem tesz közzé kéziratot. Az automatikus ellenőrzéshez az `OMI_PUBLICATION_CHECKS=true` kapcsoló szükséges. A háttérfolyamat percenként keres esedékes tételeket, ugyanazt a rekordot legkorábban egy óra múlva vizsgálja újra. Téves hozzárendelés a megjelenés igazolásáig a `node dist/cli/publicationLifecycle.js unbind manifest.json` paranccsal vonható vissza.

A lezáráshoz egyező rendszer, beküldés és publikáció, mindkét szinten megjelent állapot (3), a választott nyelvű cím és legfeljebb mai megjelenési dátum szükséges. A fájlátadás és az előjegyzés önmagában kevés. A lezárás a megfigyelt állapotot rögzíti, későbbi visszavonásokat nem követ.

### Archívumi átvétel és hordozható igazolás

Az archívum külön átvételi igazolását a kiadói üzemeltető ellenőrzi. Az `ack.json` példája egyetlen azonosított fájl átvételét rögzíti. A lenyomatnak egyeznie kell az egyik kiadott fájléval, az átvétel ideje a megjelenés és a jelen közé essen.

```json
{"service":"Példaarchívum","accession":"demo-17","acceptedAt":"2027-01-01T00:00:00Z","artifactDigest":"<SHA-256>"}
```

A `node dist/cli/publicationLifecycle.js archive SIGNATURE_UUID ack.json` parancs a helyi adatbázisba ír. Nem lép kapcsolatba a megőrzési szolgáltatóval. Az eredeti archívumi igazolást őrizze meg külön.

A szerző az **Újabb bizonyítékok lekérése** után mentse újra az `.omi` fájlt. A korábbi példányok maguktól nem frissülnek. A **Publikációs igazolás ellenőrzése és mentése** a beállított Stúdió megbízhatósági listája alapján ellenőrzi a kibocsátó Ed25519- és ML-DSA-65-aláírását és a revízióhoz kötést. A `.publication.json` az eredeti szerzői bizonyítékot is tartalmazza. Megosztás előtt vegye figyelembe a személyes adatokat. A kiadói kapcsolat azonosítója és hitelesítő adatai nem részei az igazolásnak. Az igazolás önmagában nem minősített aláírás és nem vállal tartós megőrzési garanciát.

### Korábbi helyi aláírások visszanyerése

Az új aláírásokat és bizonyítékfrissítéseket a munkakézirat őrzi. Egy példány mentésekor a régi, fiókhoz nem rendelt böngészőtárhelyből semmi nem kerül automatikusan a fájlba. A korábbi helyi adatokat a Stúdió nem törli. A hitelesített ORCID-identitással a szerző az aláírási panel **Korábbi helyi aláírások visszanyerése** műveletével kérheti az egyező bizonyítékok visszanyerését. Az aktív munkakézirat revíziójának tényleges lenyomata, a hitelesített identitás és a beállított szerver független bizalmi listája is egyezzen. Ha a régi bizonyíték formátuma már nem ellenőrizhető, vagy a kibocsátó nem megbízható, a helyi adat megmarad; az eredeti profilt elkülönítve kell megőrizni és felülvizsgálni. A visszanyert bizonyítékot a kézirat mentésével lehet hordozhatóvá tenni. A szerkeszthetőséget az aláírás nem korlátozza. Az API új útvonala `/api/v1/signatures`, a korábbi `/api/signatures` ugyanazokat a kezelőket és korlátokat használja; a szerver és a kliens frissítése együtt szükséges.
