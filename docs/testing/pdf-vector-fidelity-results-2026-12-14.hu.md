# PDF-vektorhűség — mérési jelentés

**Mérés:** 2026. december 14. · **Forrás:** [PR #1504](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1504), [képszerkesztési útmutató](../image-editing.hu.md).

**Alapverzió:** `30e324ed35cb8be4d7c92d51cdf59bac5ee57f85`. A mérés az erre épülő javított munkafán készült. A feladat során nem történt merge.

## Eredmény

A kilencoldalas referencia-kézirat mind a négy PDF-kimenete ténylegesen elkészült. A betűkontúrok, a Bézier-görbék és a páros-páratlan vágógörbe mindegyikben teljesítik a vektoros és geometriai követelményeket. Teljes vektorhűség egyik útvonalon sem igazolható: a Chromium a luminanciamaszkot raszteresíti; a nyomdai CMYK-konverzióban a színátmenetek is képpé válnak. A szigorú teszt ezért helyesen **hibás kilépési kóddal, `fail` állapotban** zárult.

Ez a táblázat a vektoros reprezentáció megőrzését értékeli, nem a PDF/X-szabványosságot vagy a kalibrált nyomdai színhűséget.

| Referenciaeset | Böngészős | Helyi | PDF/X-4, CMYK | PDF/X-1a, CMYK |
| --- | --- | --- | --- | --- |
| Szerkesztett OTF-betűkontúrok | pass | pass | pass | pass |
| Bézier-görbék és ellipszisív | pass | pass | pass | pass |
| Páros-páratlan vágógörbe | pass | pass | pass | pass |
| Alfamaszk | pass | pass | pass | fail — lapítva |
| Luminanciamaszk | fail — raszter | fail — raszter | fail — raszter | fail — lapítva |
| Csoportos átlátszóság | pass | pass | pass | fail — lapítva |
| Lineáris színátmenet | pass | pass | fail — raszter | fail — raszter |
| Sugárirányú színátmenet | pass | pass | fail — raszter | fail — raszter |
| Luminanciamaszk és színátmenet | fail — rasztermaszk | fail — rasztermaszk | fail — raszter | fail — lapítva |
| **Teljesített objektumesetek** | **7/9** | **7/9** | **5/9** | **3/9** |

A böngészős és helyi kimenet képi összevetése **9/9**, a 30 célzott próba **30/30** eredménnyel sikeres. A két nyomdai kimenet geometriai összevetése egyaránt **9/9**. A nyomdai színes próbák teljes megjelenítési értékelése **`unverified`**, mert a használt általános CMYK-profilhoz nem tartozik kalibrált referencia. A fehér ellenpróbák — például a betű belső nyílása — a CMYK-ágon is kötelezők és sikeresek.

A PDF/X-1a élő átlátszóságot lapító viselkedése a cél korlátja. A `fail` itt azt jelenti, hogy az eredeti SVG vektoros szerkezete nem maradt meg; ebből önmagában nem következik hibás PDF/X-1a-megfelelőség.

## A referencia és az ellenőrzés módszere

A `tests/fixtures/pdf-vector-fidelity/manuscript.omi` visszanyitható Stúdió-munkacsomag. Mellé hordozható JSON, eredeti és szerkesztett SVG-k, statikus OTF/CFF-tesztfont, három valódi exportfüggvénnyel előállított HTML-forrás és gépi manifest készült. A generátor a Stúdió saját parserével és konténerellenőrzőjével visszaellenőrzi a csomagot. Mind a **27 generált fájl determinisztikus**, az újragenerálás bájtra azonos eredményt adott.

A kilenc A4-es oldalon egy-egy 160 × 192 mm-es ábra van, azonos helyen; nincs a mérést szennyező fejléc vagy szöveges felirat. Az első oldal egy valódi, szintetikus OTF-font `OAO` szövegének körvonalazásából származik. Az első O csomópontját a Stúdió saját vektorszerkesztő kernelével módosítottuk. A forrás és a szerkesztett állapot külön assetként és előzményként megmarad.

A belső objektumellenőrző a pypdf dekódolt `ContentStream` műveleteit olvassa. A ténylegesen végrehajtott oldaltartalomból követi a Form XObjectokat, clippinget, patternöket, shadingeket, ExtGState-et és a soft-mask csoportokat. A pusztán erőforrásként jelen levő, de meg nem hívott görbe vagy shading nem bizonyíték. A `n` művelettel eldobott görbe sem számít festett kontúrnak.

Külön ellenőrzi a `Tj`/`TJ` és egyéb szövegrajzoló műveleteket, az Image XObjectokat és inline képeket, az alkalmazott 0.5-ös alfaértékeket, az oldalszámot, a TrimBox méretét és az effektív PDF-verziót. A 0.5-ös alfa elvárt készleténél 1e-6 toleranciát alkalmaz. A JSON minden PDF SHA-256-azonosítóját, az objektumhivatkozásokat, a bejárási útvonalat és a megfigyelt értékeket is tartalmazza.

A képi referencia a forrás SVG közvetlen Chromium-megjelenítéséből készül. A tényleges PDF-et külön a Poppler rendereli 144 dpi felbontáson. A geometriai kapu 2 pixeles élillesztési toleranciát és legfeljebb 2% meg nem egyező festett területet enged; az RGB-kapu átlagos csatornahibája legfeljebb 8, a 32-nél nagyobb eltérésű képpontok aránya legfeljebb 3.5%. Mindezek mellett a manifest 30 célzott, szigorú szemantikus próbája is kötelező. Ezek képesek a globális toleranciába beleférő kis betűnyílás-hibát is felismerni.

## Konkrét belső PDF-bizonyítékok

- **Betűkontúrok:** az első oldal mind a négy PDF-ben 5 festett path-ot és 5 festett görbeszakaszt tartalmaz, 0 Image és 0 szövegrajzoló művelet mellett. A számlálóban a háttér path-jai is szerepelnek. A geometriai összevetés és a fehér belső nyílások próbái mindegyik útvonalon sikeresek; a módosított kontúr színes pontpróbája a böngészős/helyi RGB-kimenetben igazolt, a nyomdai színérték külön nem igazolt.
- **Átlátszóság:** a böngészős, helyi és PDF/X-4 kimenetben az alfamaszk és a csoportátlátszóság ténylegesen használt tört alfaértéke `[0.5]`. A maszk-/csoportszerkezet is élő marad.
- **Luminanciamaszk:** a böngészős és helyi PDF 5. oldalán a `23 0 R` Image és annak `24 0 R` soft-mask képe ténylegesen meghívódik. A 9. oldalon ugyanez a `44 0 R` és `45 0 R` objektumpár. A böngészős képek 1892 × 2270, a helyi képek 1891 × 2269 képpontosak. A bejárás az oldalból a Form és az ExtGState `/SMask /G` láncon át jut el hozzájuk.
- **Színátmenetek:** a böngészős/helyi lineáris és sugárirányú átmenet ténylegesen használt `ShadingType 2`, illetve `ShadingType 3`. A PDF/X-4 CMYK-konverzió után a 7. oldalon a `60 0 R` kép 227 × 189, a 8. oldalon a `66 0 R` kép 227 × 236 képpontos. A vektoros shading-követelmény nem teljesül.
- **Dokumentumszerkezet:** mind a négy PDF 9 oldalas, a mért oldalméret a megadott 0.5 mm-es tolerancián belül A4. Effektív PDF-verziók: böngészős 1.4; helyi 1.7; PDF/X-4 1.6; PDF/X-1a 1.3. A célzott dokumentumellenőrzés mindegyiknél `pass`.

Az objektumszámok az átadott PDF-bájtokra vonatkoznak; más renderelés objektumszámozása eltérhet. A teszt szemantikát ellenőriz, nem ezeket a sorszámokat égeti be.

## Elkészített javítások

### 1. A nyomdai szerkezeti ellenőrző bejárása

A régi ellenőrző elfogadott olyan PDF/X-1a-ként vizsgált fájlt is, amelyben az Image `/SMask` élő átlátszóságot tartalmazott. Több beágyazott maszk-, pattern-, shading- és Type3 font-erőforrás kimaradt a bejárásból. A javítás ezeket is ellenőrzi, és figyelembe veszi a lap-/Form-transparency groupokat és az `/SMaskInData` értékét.

A fedettséget leíró maszkadatot külön kezeli a nyomtatandó színképektől, így nem kényszeríti tévesen CMYK-színképpé. Az ismételten hivatkozott képet csak egyszer számolja. A PDF/X-4-ben megengedett átlátszóság és a PDF/X-1a-ban megengedett kemény maszkolás továbbra is használható.

### 2. A PDF-verzió megőrzése

A pypdf-klónozás után a fájlfejléc alapértelmezett PDF 1.3-ra eshetett vissza. Az előkészítés és az oldaldoboz-normalizálás most explicit megőrzi a forrás, illetve a konverter kimenetének fejlécét. Az ellenőrző a fejléc és a Catalog `/Version` maximumát veszi figyelembe; PDF/X-4-nél legalább 1.6-ot követel.

### 3. A böngészős nyomtatási helper képei és készültsége

Az `openPdfPrintView` korábban csomaghoz viszonyított képhivatkozást adhatott a Blob-dokumentumnak, amely ott nem volt feloldható. A javítás a tényleges `buildPdfArtifactDocument` útvonalon beágyazza az ellenőrzött asseteket, és nyomtatás előtt megvárja a megfelelő dokumentumot, a fontokat és a képek dekódolását. A popup még az első aszinkron lépés előtt megnyílik. Bezárás vagy hiba esetén megszűnik a várakozás, és felszabadul a Blob URL.

Ehhez az exportált helperhez nem találtunk jelenlegi felületi hívót; a hibát a helper tényleges böngészős futtatásával igazoltuk. A javítás tehát nem bizonyít korábban reprodukált hibát az összes felületi PDF-gombnál.

## Teszteredmények

| Ellenőrzés | Eredmény |
| --- | --- |
| Új PDF-objektumellenőrző kontrolljai | 52/52 sikeres |
| Új képi ellenőrző kontrolljai | 8/8 sikeres |
| Nyomdai szerkezeti/verzióregressziók | 30/30 sikeres, 0 kihagyott |
| Böngészős nyomtatási helper unit tesztjei | 8/8 sikeres, 0 kihagyott |
| Új kontrolltesztek összesen | **98/98 sikeres** |
| Meglévő SVG-, vektor-, asset- és HTML/exportregressziók | **127/127 sikeres** |
| Meglévő nyomdai és print-production regressziók | **33/33 sikeres, 0 kihagyott**, valódi PDF/X-4 és PDF/X-1a konverzióval |
| Valódi Chromium popup E2E | **2/2 sikeres** |
| Teljes ESLint | Sikeres |
| TypeScript `tsc -b` | Sikeres, a szükséges generálás után |
| Determinisztikus fixture-újragenerálás | 27/27 fájl bájtra azonos |
| Hiányzó renderer és elavult mérési fájlok negatív kontrollja | Helyes `unverified`; szigorú kilépés 1; korábbi eredmények eltávolítva |
| Valódi négyutas vektorhűségi futás | **fail**, a fenti raszteresedések miatt |

A 30 nyomdai regresszió ugyanazon tesztkészlettel, az eredeti alapkódon **8 sikeres / 22 sikertelen**, a javított kódon **30 sikeres / 0 sikertelen** eredményt adott. A 22 bukás tesztelvárást jelent, nem 22 egymástól független termékhibát.

A popup E2E tényleges kattintást, ablaknyitást, Blob-navigációt és SVG-dekódolást használ. Csak az operációs rendszer nyomtatási párbeszédablakának megnyitása van helyettesítve; a vektorhűségi mérés ettől külön valódi PDF-bájtokat készít.

A meglévő nyomdai csomagból 16 print-production, 15 pressPdf és 2 pressPdfWorker teszt futott. Az `OMI_RUN_PRESS_SMOKE=1` és `OMI_RUN_PRESS_RENDER=1` mellett az ICC-, oldaldoboz-, spot plate- és nyomdai jelölésvizsgálat, továbbá az egyoldalas HTML → Vivliostyle → ICC PDF/X útvonal is ténylegesen lefutott. A teljes alkalmazás összes tesztjét nem futtattuk újra.

## Környezet és reprodukálás

| Eszköz | Tényleges verzió / beállítás |
| --- | --- |
| Node.js | 24.24.0 |
| Python | 3.12.16 |
| Chromium | 158.0.8127.0 |
| Vivliostyle CLI / core | 11.0.4 / 2.43.2 |
| Ghostscript | 10.05.1 |
| pypdf / Pillow | 6.21.4 / 13.0.0 |
| Nyomdai profil | Ghostscript `default_cmyk.icc`, kifejezetten `printer-cmyk` célként beállítva |
| Színkonverzió | Relatív kolorimetrikus; fekete pont kompenzációja és fekete megőrzése bekapcsolva |
| Nyomdai díszítőelemek | Kifutó 0 mm, vágójelek kikapcsolva |

A Playwright alapértelmezett Chromium-letöltése ebben a környezetben 403-mal leállt. A tényleges mérést egy másik elérhető Chromium-disztribúcióval végeztük; az ellenőrző rögzíti az alkalmazott motort. A Ghostscript telepítés hiányzó CMap-erőforrásait a telepített Poppler CMap-készletével, explicit erőforráskönyvtárral pótoltuk. Ez környezetbeállítás volt, nem az alkalmazás tesztfeltételeinek lazítása.

Az ICC SHA-256-azonosítója:

```text
8472fa1493a024b800b67dee9424835ec0c41ab79490200ae8ec4a689fd1b9a9
```

A telepítési részleteket az [automatizálási útmutató](pdf-vector-fidelity.hu.md) tartalmazza. A fő parancsok:

```bash
npm run fixture:pdf-vector
npm run test:pdf-vector:unit
npm run test:pdf-vector -- --include-pdfx1a
npm run test:pdf-vector:browser
```

A renderelő futás előtt a Chromium, a Vivliostyle és a Ghostscript elérési útját, valamint az ICC-fájlt és annak ellenőrzött SHA-256-értékét a dokumentált környezeti változókkal kell megadni. A futtató nem helyettesít hiányzó motort távoli kiszolgálóval vagy korábbi PDF-fel. A `test:pdf-vector` alapértelmezésben szigorú: a kért vektor/geometriai `fail` és `unverified` egyaránt hibás kilépést okoz.

**2026-12-16-i pontosítás:** a szigorú diagnosztika most a külön `press-vector-fidelity.yml` kézi workflow-ban fut; a lent rögzített korábbi eljárás történeti állapot.

A CI-be bekerült az új kontrolltesztcsomag és a fixture-újragenerálás. A `Press PDF and ink production` workflow kézi `vector_fidelity` kapcsolója bekapcsolja a teljes renderelést és az eredménycsomag feltöltését. Az ismert veszteségek ott is hibát okoznak. Távoli GitHub Actions-futást ebben a munkamenetben nem indítottunk.

## Nyitott korlátok és nem igazolt eredmények

**Igazoltan fennmaradó veszteség:** a Chromium luminanciamaszkjainak raszteresedése, illetve a Ghostscript RGB→CMYK shading-konverziója. Az utóbbi viselkedést a [Ghostscript 10.05.1 dokumentációja](https://ghostscript.readthedocs.io/en/gs10.05.1/VectorDevices.html) is leírja (`MaxShadingBitmapSize`). A teljes megoldásnak a maszk szemantikáját és a kért nyomdai színkonverziót egyaránt meg kell őriznie. Ezeket a tulajdonságokat nem szabad kikapcsolni pusztán a vektoros teszt sikeréért.

**Nem igazolt:** a Windows/macOS/Android alkalmazás teljes telepített folyamata és IPC-kapcsolata; a rendszer nyomtatási párbeszédablakai; Firefox/Safari; minden felhasználói font, változó font és komplex írásrendszer; tetszőleges SVG-szűrő; tényleges nyomdai RIP; kalibrált FOGRA51/52/39-színhelyesség; teljes, független ISO PDF/X-hitelesítés. A nyomdai jelentésekben az `independentPdfXValidation` értéke továbbra is `not-run`.

A használt általános CMYK-profil nem FOGRA51-proof. A fixture stíluslapjában megadott cél és a mérésben kifejezetten konfigurált tesztprofil külön rögzített adat. A célzott szerkezeti `pass` nem teljes PDF/X-tanúsítás.

## Bizonyítékok és azonosítók

A mérési csomag tartalmazza a négy tényleges PDF-et, a hozzájuk tartozó `.objects.json` és `.visual.json` jelentéseket, a nyomdai jelentéseket, a forrás HTML-eket, a PNG-referenciákat és a kivágott eredményeket, valamint a futási naplókat. Az összesítőben a rendereléskor használt manifest és a későbbi, szigorúbb alfaérték-ellenőrzést tartalmazó manifest külön hash-t kapott. Ugyanazokat a változatlan PDF-bájtokat elemeztük újra; sem a forrás SVG, sem a HTML, sem a renderelt eredmény nem változott emiatt.

| Fájl | SHA-256 |
| --- | --- |
| `manuscript.omi` | `186ec0766db9e373b75df0e06a0de138ea477a9163678a8f322f9262797d2e7d` |
| `manuscript.omi.json` | `4ba0a03f09267e8286ccc5cb46eeea493bcda857e0486332e8219cf37cabb6b1` |
| `browser.pdf` | `a55865b50ecce25b3d2fbe610fbd8d96a5abcca53f7acb5c0c3309be78a5f885` |
| `local.pdf` | `edf04ff00af999fa51fa18e1bffc6f8bf408eb9b92077783d5c0daa2a4f9332d` |
| `press-pdfx-4.pdf` | `1be6c307fe66f070a3ac928b9b93973b626629220030a8c835509b494d617843` |
| `press-pdfx-1a.pdf` | `806b562d135c9487616489ebb284fb973cd74222379f5211fffb49cd5fb46369` |

A jelentésben szereplő mérési állítások elsődleges bizonyítékai ezek a fájlok és a velük hash szerint összekötött gépi jelentések. A kapcsolódó W3C-szemantika: [CSS Masking, mask values](https://www.w3.org/TR/css-masking-1/#MaskValues).
