# Paleográfia és kézírás-felismerés

Egy már megfejtett szó vagy rövidítés segíthet ugyanannak az írásképnek a megtalálásában a kézirat más részein. A kutató az eredeti képrészletet és a hozzá tartozó betűhű olvasatot együtt rögzíti olvasási kulcsként. A Stúdió az aktuális lapon keres hasonló írásképeket. Minden javaslatot külön kell ellenőrizni.

## Az első olvasási kulcs

1. A **Kutatási modulok** között kapcsold be a **Paleográfia és kézírás-felismerés** modult, majd válaszd az **Olvasási munkatér megnyitása** gombot.
2. A **Lap megnyitása** gombbal válassz egy PNG-, JPEG- vagy WebP-képet. Ha már van megfelelő kép a megnyitott OMI-kéziratban, válaszd ki a listából, majd kattints az **Eredeti használata** gombra. A Stúdió a megőrzött eredeti felvételt veszi elő, így a vektorizált ábrához is visszakereshető a kézirat képe, ha a forrás rendelkezésre áll.
3. Add meg a jelzetet, a fóliót és az írnoki kéz azonosítóját. Több kéz esetén használj következetes elnevezést, például „A kéz” és „B kéz”. A besorolást a kutató végzi.
4. Húzz szoros keretet egy jól olvasható szó köré. Hagyd benne az ékezeteket és a rövidítésjelet. Billentyűzettel a képre lépve az Enter létrehoz egy kezdőkeretet. Az X és Y a bal felső sarkot jelöli, a szélesség és magasság az eredeti, helyes tájolású kép képpontjaiban értendő.
5. A **Betűhű olvasat** mezőbe az átírási szabályaid szerinti alakot írd. Szemléltető példaként a „Kglmed” rövidítés feloldása „Kegyelmed” lehet. A **Feloldás** mezőben ezt külön tárolhatod. A modernizált alaknak, az alternatív olvasatnak és a kutatói jegyzetnek saját mezője van.
6. Az **Olvasat jóváhagyása** menti az első kulcsot. Ha kevés a felismerhető tinta, kapcsold be a **Felismert tinta megjelenítése** nézetet. Halvány vonásokhoz csökkentsd a kontrasztküszöböt. Ha még nem dönthető el a szó, mentsd bizonytalanként.

## Találatok ellenőrzése

Válassz egy olvasási kulcsot, majd kattints a **Hasonló írásképek keresése** gombra. Másik fólió vizsgálatához válts a kívánt lapra, és válaszd ki ugyanazt az írnoki kezet. A keresés az adott kéz ellenőrzött mintáit használja. Az eredményeket kék szaggatott keret jelöli. A találat kiválasztása megmutatja a forráshelyet és a javasolt szöveget.

| Döntés | Következmény |
| --- | --- |
| Jóváhagyás | Az új előfordulás is ellenőrzött mintává válik. |
| Javítás és jóváhagyás | A javított olvasat lesz az új minta. A projekt megőrzi az eredeti javaslatot és annak pontszámát. |
| Bizonytalan olvasat | A változat és a jegyzet megmarad. A kereső kihagyja az új minták közül. |
| Elutasítás | Ezen a lapon ugyanahhoz a kézhez és betűhű alakhoz a kereső kihagyja az elutasított előfordulást. |

A zöld keret ellenőrzött, az okkersárga bizonytalan olvasatot jelöl. Az **Olvasatok** listájából egy korábbi döntés újra megnyitható. Ha egy elutasítást törölsz, az a részlet újra megjelenhet a találatok között.

## Mit jelent a pontszám?

A program a környező papírhoz képest sötétebb tintát keresi, majd 16 × 8 mezőben összehasonlítja a tinta eloszlását. Öt méretarányt vizsgál. A kiválasztott mintához legfeljebb két további, ugyanahhoz a kézhez és pontosan azonos betűhű olvasathoz tartozó példát vesz figyelembe. Legfeljebb 30 találatot mutat legalább 74 pontos alaki hasonlósággal.

**A 90/100 értékből nem következik, hogy az olvasat 90% valószínűséggel helyes.** Egy folt, egy áthúzás vagy egy másik szó is hasonlíthat a mintára. A kereső a lap legfeljebb 1600 képpontos hosszabbik oldalú munkaképét használja. Nagyon eltérő méret, elfordulás, egymásba érő sorok vagy apró betűk esetén előfordulhat, hogy egy azonos szó kimarad.

Ez az első változat az ismert írásképek keresését segíti. A teljes lap folyó szövegének automatikus átírása és az önálló írnokazonosítás további fejlesztést igényel. A mesterséges próbákból történeti kéziratokra vonatkozó pontosság nem számítható.

## Írásminta vizsgálata és mentése

A **Részlet vizsgálata és vektorizálása** gomb újra az eredeti képből vágja ki a kijelölt részletet. Nagyítás után az ecsettel pótolhatod a hiányos vonásokat, a radírral eltávolíthatod a tévesen észlelt tintát. Az **Írásminta mentése SVG-ként** átlátszó hátterű, szerkeszthető körvonalakat ment a kivágás méretében. A kézi tintajavítás csak az SVG-re vonatkozik. A forráskép, a keresési minta és az OMI-kézirat változatlan marad.

A javítóeszközöket a [képszerkesztő útmutatója](image-editing.hu.md#kézírás-vektorizálása) ismerteti.

## Adatkezelés és továbbadás

Az elemzés helyben fut. A modul a képeket és az olvasatokat nem küldi a Stúdió szerverére vagy külső felismerő szolgáltatásnak. A [Transkribus-kapcsolat](transkribus.md) a kritikai kiadás külön eszköze.

- A böngésző a felhasználóhoz és a munkatérhez rendelve tárolja az olvasatokat. Az **Új képek megőrzése ezen az eszközön** külön, választható helyi képmásolatot készít. A **Helyi képmásolat törlése** megőrzi az olvasatokat. A **Lap eltávolítása** a laphoz tartozó olvasatokat is törli a projektből.
- A **Projekt exportálása** JSON-fájljában a jelzet, fájlnév, SHA-256-ellenőrzőösszeg, méret, koordináták, írnoki kéz, ellenőrzött mintajellemzők, mentett döntések és jegyzetek szerepelnek. Megosztás előtt ellenőrizd a kutatói jegyzeteket és a fájlneveket. **Az eredeti felvételeket külön őrizd meg.** A böngészőadatok törlése a helyi projektet és az itt tárolt képmásolatokat is eltávolíthatja.
- A **Projekt importálása** hozzáadja az új lapokat és olvasatokat. Ütközéskor a korábbi projekt érintetlen marad. Az **Eredeti kép társítása** a fájl ellenőrzőösszegét és a kép méreteit is összeveti. Az újratömörített vagy átméretezett fájl külön forrásnak számít.
- Az **Ellenőrzött olvasatok · TXT** az ellenőrzött betűhű alakokat adja ki a forráshellyel, a rögzítés sorrendjében. A szerkesztőben külön jóváhagyással illeszthető be egy kiválasztott olvasat és a hozzá tartozó forrás. A feloldás, az alternatívák és a jegyzetek a projektben maradnak.

## Telepítés és korlátok

A modul azonosítója `org.omi.palaeography`. Ha a telepítés saját `STUDIO_ENABLED_MODULES` listát használ, az azonosítót add hozzá a meglévő értékekhez. Az alapértelmezett listán már szerepel. A kutató ezután a munkaterében aktiválhatja. Az elemzéshez külön szerveroldali felismerőmotor vagy API-kulcs nem szükséges.

Egy forráskép legfeljebb 32 MiB és 40 millió képpont lehet. Egy projekt legfeljebb 200 lapot és 3000 döntést tartalmazhat, a JSON mérethatára 3 MiB. A böngésző szabad tárhelye korábban is elfogyhat.
