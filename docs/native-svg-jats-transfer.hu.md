# Biztonságos, natív SVG-átadás a Studio, az OJS és az OMP között

## Cél és kiindulópont

A Studio [#1504](https://github.com/open-manuscript-initiative/open-manuscript-studio/pull/1504)
változtatása 2026. december 14-én beépült. A képszerkesztő megőrzi az aktuális
SVG-t, a betűkből készített kontúrokat és a szerkeszthető eredetit. A korábbi
közvetlen JATS-átadás azonban minden SVG-ből PNG-t készített, mert az OJS-plugin
`JatsArticleImages` osztálya csak raszteres MIME-típusokat fogadott.

Ez a változtatás a jóváhagyott, aktuális SVG-ábrát adja át bájtpontosan, ha
az adott OJS-cikk kifejezetten támogatja a közös statikus profilt. A szerkesztési
előzmények és a megőrzött eredetik nem kerülnek automatikusan a cikkbe.

A kapcsolat a meglévő `omi-publication-artifact/1` protokoll kiegészítése.
Nem vezet be új publikálási műveletet, jogosultságot vagy nyilvános fájltárat.
A natív JATS-forrás továbbra is a tervezett lapszám pontosan azonosított
cikkéhez és publikációverziójához kötődik, az elsődleges cikknyelven.

Az OMP ugyanezt a képprofilt használja az önálló tanulmány és a kötetből
kivetített fejezet JATS-korrektúrájához. Az OMP saját publikációs formátumához
és fejezetazonosítójához kötött kiterjesztést külön szakasz ismerteti alább.
Teljes kötethez továbbra is PDF/EPUB készül; ez a változtatás nem vezet be
BITS-átadást vagy teljeskötet-JATS-ot.

## OJS: képességfelismerés

A személyes szerkesztői hitelesítéssel végzett `inspect` válasz
`nativeJats` objektuma az eddigi `locale`, `genreIds` és `imageUrlTemplate`
mezők mellett a következőt tartalmazza:

```json
{
  "imageTransfer": {
    "protocol": "omi-jats-images/1",
    "mediaTypes": [
      "image/png", "image/jpeg", "image/gif", "image/webp",
      "image/tiff", "image/bmp", "image/svg+xml"
    ],
    "maxBytes": 25165824,
    "maxImages": 100,
    "svg": { "profile": "omi-svg-static/1", "maxBytes": 4194304 }
  }
}
```

A `maxBytes` a cikk összes egyedi képfájljának dekódolt bájtösszege, nem a
base64-karakterek száma. Az SVG-k egyenként legfeljebb 4 MiB méretűek lehetnek;
a képszám legfeljebb 100, a teljes képmennyiség legfeljebb 24 MiB. A Studio
az alacsonyabb fogadói korlátot is tiszteletben tartja, és a hirdetett nagyobb
értékekkel nem emeli saját felső korlátait.

A plugin verziószáma önmagában nem kapcsolja be az SVG-t. Hiányzó, hibás,
ismeretlen protokollú vagy ismeretlen SVG-profilú válasz esetén a Studio
megtartja a helyi PNG-kompatibilitási útvonalat. A natív támogatás nem
felhasználó által beküldött kapcsolóból származik: a Studio szervere közvetlenül
az OJS-től, ugyanazzal a szerkesztői hitelesítéssel újra lekéri azt.

A képesség elvesztése, a cél-URL megváltozása vagy a munkafolyamat-token
elavulása megállítja a már előkészített átadást. Új előkészítés szükséges.
A rendszer nem küld újra automatikusan módosított vagy PNG-vé alakított
csomagot egy már megkísérelt átadás után.

## Közös statikus SVG-profil

Az [OMI-forrás](https://github.com/open-manuscript-initiative/omi/tree/498df100d128d8979cefb8f2628b0bbce115caa6/static)
rögzíti a profilt, a képesség sémáját és a mintákat. A Studio
[verziózott végpontja](api/editorial-v1.openapi.json)
a `POST /api/v1/integrations/connections/{connectionId}/publication-artifact`.
A korábbi cím ugyanazt a kezelőt éri el; hibás válasz után a kliens
nem próbálkozik újra a régi címen. Lásd [ADR-041](architecture/adr-041-jats-images.md).

A géppel olvasható profil a Studio
`server/src/contracts/omi-svg-static-v1.json` fájljában, valamint az OJS- és
OMP-plugin `schemas/omi-svg-static-v1.json` fájljában azonos. A böngésző és a Studio
szervere ugyanazt a tiszta TypeScript-validátort használja. A két plugin azonos
PHP-validátora ugyanebből a profilból dolgozik. Az azonos tesztkorpusz segít
észlelni a két implementáció eltérését.

| Tartalom | Natív átadás |
| --- | --- |
| Görbévé alakított betű, belső lyukkal és `evenodd` kitöltéssel | Megőrzött |
| Egyenes, köbös/másodfokú Bézier-görbe, SVG-ív | Megőrzött, ellenőrzött koordinátákkal és parancsparaméterekkel |
| Alakzat, csoport, transzformáció, egyszerű szöveg | Megőrzött |
| Helyi lineáris/radiális színátmenet, megállópontok | Megőrzött |
| Helyi vágógörbe és korlátozott maszk | Megőrzött |
| Átlátszóság és engedélyezett inline megjelenítési stílus | Megőrzött |
| Beágyazott kép, `use`, minta, szűrő, külön CSS-stíluslap | A szerkesztő tágabb biztonsági ellenőrzése után PNG-kompatibilitás |
| Script, eseménykezelő, animáció, idegen XML/HTML, külső erőforrás | Elutasított |
| Túlméretes, ciklikus, hibás vagy erőforráskorlátot túllépő tartalom | Elutasított |

A profil UTF-8 XML-t követel meg. DTD, entitásdeklaráció, feldolgozási utasítás
(a megengedett XML-deklaráción kívül), `xml:base`, külső `href`, CSS-import,
CSS-escape és végrehajtható tartalom nem engedélyezett. Az azonosítóknak
egyedinek kell lenniük. A színátmenet-, maszk- és vágógörbe-hivatkozások csak
megfelelő típusú helyi elemekre mutathatnak, és nem képezhetnek ciklust.

A validátor a bájtméretet, csomópontszámot, mélységet, attribútummennyiséget,
szövegmennyiséget, koordináták számát és nagyságát, megjelenítési területet,
maszkterületet és hivatkozásokkal kibontott munkamennyiséget is korlátozza.
A részletes számok és szabályok a JSON-profilban találhatók.

Az ellenőrzés nem javítja vagy tisztítja át az SVG-t: a fogadott bájtok vagy
átmennek, vagy elutasítás történik. Így a hash és az átadott geometria
kapcsolata nem vész el egy rejtett újraszerializálás miatt.

## A PNG-visszaesés határa

Az SVG először mindig a #1504 szerkesztői SVG-ellenőrzésén megy át. A
kompatibilitási renderelés kizárólag elfogadott forrást kaphat. Ezután:

1. Ismert képesség és elfogadott natív profil: az eredeti képbájtok kerülnek a
   csomagba `image/svg+xml` típussal.
2. Régi cél, ismeretlen képesség vagy biztonságos, nem támogatott SVG-funkció:
   helyi, korlátozott PNG készül, látható figyelmeztetéssel.
3. Hibás, aktív vagy erőforráskorlátot sértő SVG: az előkészítés hibával leáll.

A PNG új SHA-256 lenyomatot kap, és a JATS-hivatkozás ehhez kötődik.
A kézirat SVG-eredetije és szerkeszthető állapota változatlan marad. A PNG
nem vektoros, ezért a visszaesés eredményét a szerkesztőnek látnia kell.

## OJS: integritási lánc

Az átadás a meglévő `jatsImages` listát használja: `sha256`, `fileName`,
`mediaType`, `contentBase64`. A következő ellenőrzések egymásra épülnek:

1. A Studio az eszközön ellenőrzi a tárolt képfájl hosszát és lenyomatát.
2. A kiválasztott ábrabájtok hash-éből képezi a célcikk `imageUrlTemplate`
   sablonjába illesztett JATS-hivatkozást. Az ismétlődő kép csak egyszer utazik.
3. A Studio szervere kanonikus base64-kódolást, dekódolt méretet, SHA-256-ot,
   MIME-típust, fájlnevet, SVG-profilt és a pontos XML-hivatkozásokat ellenőrzi.
4. Az OJS a kéréstől függetlenül újra kiszámítja saját cél-URL-jét, és maga is
   ellenőrzi a bájtokat. Hiányzó, duplikált vagy nem hivatkozott fájl nem fogadható el.
5. A fájl a JATS galley függő fájljaként kerül a privát OJS-fájltárba.
   A visszaolvasás és az átvételi elismervény az eltárolt képek hash-eit igazolja.
6. A managed SVG letöltésénél újabb integritás- és profilvizsgálat történik.

A JATS XML külön is szerepel a publikációs build lenyomatában. A Studio
ellenőrzi a visszakapott forrásfájl-azonosítót, célpublikációt, fájlnevet,
buildazonosítót, XML-hash-t és a képhash-ek teljes listáját. Nem egyértelmű
visszaigazolás esetén az állapotot az OJS-ben kell újra ellenőrizni; a rendszer
nem feltételezi, hogy egy hibás válasz szükségképpen sikertelen tárolást jelent.

A hash tartalmi azonosságot bizonyít. A szerkesztő személyazonosságát és a
célhoz való jogosultságát a hitelesített kapcsolat és az OJS engedélyei adják.

## OJS: hozzáférés és HTTP-védelem

A `jatsImage` URL továbbra is az OJS natív `article/download` műveletére
irányít át. A képet tartalmazó cikk, publikációverzió, galley és függő fájl
kapcsolata ellenőrzött. Az előnézet, a megjelent állapot, az előfizetés és
a folyóirat hozzáférési szabályai az OJS feladatai maradnak.

Az OJS-plugin az `ArticleHandler::download` hookban végzi az SVG-választ.
A támogatott OJS 3.5 ágban ez a hook a natív olvasási jogosultság és a függő
fájlhoz tartozás vizsgálata után fut. Ez a közvetlen natív letöltési URL-t is
lefedi. Egy átirányításra tett CSP-fejléc önmagában nem védené az SVG-választ.

A managed SVG-válasz kifejezett SVG Content-Type-ot, `nosniff` fejlécet,
korlátozó CSP-t és privát, nem tárolható gyorsítótárazást kap. Az útvonal nem
szolgál ki külső URL-t, nem tesz képet nyilvános statikus könyvtárba, és nem
tekinti a lenyomat ismeretét olvasási jogosultságnak.

## OMP: önálló és fejezethez kötött JATS-korrektúra

Az OMP-kérés a könyvet, a kiadványverziót, az intézményi telepítést és a
kiadót azonosítja. Fejezet esetén ehhez a fejezet, a forrásfejezet és egy
létező, még nem jóváhagyott vagy elérhető digitális publikációs formátum
azonosítója is kapcsolódik. A fejezet JATS-buildje a kivetített tanulmány
saját kéziratazonosítóját őrzi meg.

| Szakasz | Képekhez kapcsolódó mezők |
| --- | --- |
| `inspect` kérés | `jatsImageSet`: az előkészítéshez egyszer létrehozott, 32 véletlen bájtból képzett 64 hexadecimális karakter |
| `inspect` válasz | `jatsImages.imageSet`, `jatsImages.imageUrlTemplate`, `jatsImages.imageTransfer` |
| `validate` és `transfer` kérés | Ugyanaz a `jatsImageSet`, a JATS-build és a `jatsImages` képlista |
| Validálási és átvételi válasz | Azonos `jatsImageSet`, sorrendhelyes `jatsImageDigests` lista és a pontos JATS-build visszaigazolása |

Az OMP-képesség ugyanazt az `omi-jats-images/1` protokollt és az
`omi-svg-static/1` profilt jelenti, mint az OJS-nél. A Studio az ellenőrzött
célhoz készíti el a képeket és a JATS-hivatkozásokat. Az SVG-t nem támogató,
de képfogadást hirdető célhoz helyi PNG-kompatibilitási kép készül. A régebbi,
JATS-képfogadást egyáltalán nem támogató OMP-pluginhoz beágyazott helyi kép
nem küldhető; ehhez a plugin frissítése szükséges.

Az átadás előtt a kliens és a Studio szervere is újra ellenőrzi a kötött
célállapotot. Az előkészítés és az ismételt ellenőrzés ugyanazt a képkészletet
használja. Így ugyanaz az ábralenyomat több korrektúraváltozatban is szerepelhet
anélkül, hogy a letöltés összekeverné a szülőfájlokat. A megkísérelt átadás
automatikusan nem játszható újra, bizonytalan visszaigazolásnál új ellenőrzés kell.

Az OMP-plugin a képeket privát FileService-objektumokként tárolja, önálló
natív függőfájl-rekord létrehozása nélkül. A szülő korrektúrához kötött
manifest a kiadó és a könyv szerint elkülönített, plugin által kezelt
metaadat. A fájlútvonal a konkrét képkészlethez is kötődik. A törlés csak
az adott szülőfájl igazolt saját képeit érintheti; egy natív másolat nem
törölheti a forrásának képeit.

A kép URL-je a szülő JATS-fájl natív `catalog/download` műveletére irányít.
A képbájtok csak a natív vásárlási és regisztráltolvasói ellenőrzés után,
a `CatalogBookHandler::download` hookban kerülnek kiszolgálásra. A plugin
ellenőrzi a pontos könyv-, publikáció-, fejezet-, formátum- és fájlkapcsolatot,
a megjelent állapotot, a formátum jóváhagyását és elérhetőségét, valamint a
korrektúra láthatóságát. A privát képfájlok közvetlen FileService-letöltése
elutasított. A válasz ugyanazokat a CSP-, `nosniff`-, cache- és referrer-védelmeket
kapja, mint az OJS SVG-válasza; az OMP a PNG-t is ellenőrzött bájtmásolatból adja vissza.

Ez az útvonal nem biztosít nyilvános képelőnézetet egy még kiadatlan OMP-korrektúrához.
Olvasói eléréshez a szülőfájlnak át kell mennie az OMP natív megjelentetési és
hozzáférési feltételein. A natív sorrend az
[OMP 3.5.0-6 CatalogBookHandler forrásában](https://github.com/pkp/omp/blob/3_5_0-6/pages/catalog/CatalogBookHandler.php)
ellenőrizhető; a függő fájlok külön korai letöltési ágát az új képtárolás nem használja.

## Alkalmazás és ellenőrzés

A három tároló módosításai külön PR-ben alkalmazhatók. Az OJS régi Studio-klienssel
továbbra is PNG-t fogad; az új Studio a régi OJS-pluginnál továbbra is PNG-t készít.
Az OMP helyi JATS-képeinek átviteléhez az új OMP-fogadó szükséges. A natív SVG-útvonal
mindkét platformon csak az új képességet hirdető fogadóval lép működésbe.

Az új PHP-osztály és JSON-profil kötelező telepítési fájl. A plugin
csomagolási és teljességvizsgálatai ellenőrzik jelenlétüket; részleges kézi
fájlmásolás helyett teljes, ellenőrzött csomagot kell alkalmazni.

A regressziók a közös SVG-korpuszt, a natív és PNG-kimenetet, a pontos
bájtmegőrzést, a képességvesztést, a hamisított hash-t/MIME-t/base64-et,
a más cikkre mutató hivatkozást, valamint a PHP letöltési és tárolási
ellenőrzéseket fedik. A forráskód- és izolált tesztek mellett kiadás előtt
külön OJS-környezetben ellenőrizendő az előfizetői/anonim olvasás, az
előnézet, a közvetlen letöltés és a válasz tényleges HTTP-fejlécei.
Az OMP-regressziók a fejezetkivetítés kéziratazonosítóját, a képkészlet és a
szülőfájl kötését, a PNG-visszaesést, az elavult képességet és visszaigazolást,
a privát útvonal védelmét és az idegen fájl törlésének elutasítását is vizsgálják.
Külön OMP-telepítésen a fizetős és regisztrációhoz kötött olvasás tényleges
HTTP-folyamata is ellenőrizendő.

Ez a szerződés a vektorbájtok átadását és védelmét határozza meg. Nem igazolja
egy tetszőleges JATS-megjelenítő SVG-támogatását, illetve a böngészős, helyi
vagy nyomdai PDF-renderelők minden SVG-effektusának vektorhűségét.
