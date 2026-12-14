# Képszerkesztés a Stúdióban

A kézirat raszteres ábrái közvetlenül a Stúdióban szerkeszthetők. A feldolgozás
a felhasználó eszközén történik. A szerkesztő megőrzi az eredeti képet, és a
beállítások elfogadásakor külön PNG-változatot készít a kiadványhoz.

## Megnyitás és használat

A kéziratban az ábra mellett válaszd a **Kép szerkesztése** gombot. A DTP-nézetben
jelöld ki a képet tartalmazó keretet, majd a keret tulajdonságainál nyisd meg
ugyanezt a szerkesztőt. A művelet a kerethez kapcsolt kéziratábrát módosítja;
a DTP-keret helyét, méretét és elforgatását megőrzi.

1. **Kivágás:** jelöld ki a megtartandó részt, mozgasd a kijelölést, vagy húzd a
   sarkait. A koordináták és a méret képpontban is megadhatók. Választható szabad,
   eredeti, négyzetes, 4:3, 3:2, 16:9 és álló 3:4 képarány.
2. **Forgatás és tükrözés:** használd a balra/jobbra forgatást, adj meg pontos
   szöget, vagy tükrözd a képet vízszintesen, illetve függőlegesen.
3. **Színállítás:** külön szabályozható a fényerő, a kontraszt és a telítettség;
   a szürkeárnyalatos megjelenítés egy kapcsolóval választható.
4. **Kimeneti méret:** a szélesség csökkenthető; a magasság arányosan követi.
   A szerkesztő nem nagyítja fel a képet a rendelkezésre álló felbontás fölé.
5. **Ellenőrzés:** az eredeti és a szerkesztett előnézet között válthatsz.
   A párbeszédablak saját visszavonása és újraalkalmazása a próbálgatásokat kezeli.
6. **Elfogadás:** az alkalmazó gomb készíti el az új képet, és menti a változást
   a kézirat előzményeibe. A megszakítás vagy az Escape elveti a még el nem
   fogadott módosításokat.

Az alapbeállítások visszaállítása az aktuális próbálgatást nullázza. Az eredeti
kép visszaállítása külön művelet: a kéziratban ismét az eredeti fájl bájtjai és
korábbi képméretei lesznek érvényesek. A kép újbóli szerkesztése mindig a
megőrzött eredetiből indul, így a többszöri módosítás nem okoz ismételt
veszteséges tömörítést.

## Mentés és közzététel

Az `.omi` munkacsomag megőrzi az eredeti és a szerkesztett képet, valamint a
szerkesztési beállításokat. A JSON-munkafájlban a hordozhatósághoz szükséges
képadatok beágyazva maradnak. A natív mentés és a közvetlen JSON-export az
eszközön tárolt képfájlokat is feloldja, mielőtt létrehozza a munkafájlt.

A korábbi, csak képhivatkozást tartalmazó JSON-kéziratok akkor is menthetők,
ha egy még nem szerkesztett kép fájlja éppen nem érhető el. A mentés megőrzi
a hivatkozást és a kép metaadatait; a hiányzó képfájlt nem tudja pótolni.
A szerkesztett képnél az eredetinek és az elfogadott változatnak is
rendelkezésre kell állnia. A sérült képadatok ellenőrzése és a kiadványexport
képfájlokra vonatkozó követelményei továbbra is érvényesek.

A kiadvány képe a jóváhagyott PNG. A HTML-csomag, az EPUB és az Office-export a
szerkesztett képet tartalmazza; az eredeti kép és a szerkesztési recept a
munkapéldány része. A PDF-előállítás a közös kiadványforrást használja.
A képaláírás, az alternatív szöveg és a kéziratbeli hivatkozások megmaradnak.

## Támogatás és határok

- PNG, JPEG és nem animált WebP forrás szerkeszthető. A JPEG EXIF-tájolását
  a képszerkesztő figyelembe veszi.
- A forrás legfeljebb 32 MiB és 40 millió képpont lehet. A végleges PNG
  legfeljebb 16 millió képpont, oldalanként 16 384 képpont és 25 MiB lehet.
  Nagyobb képnél a kivágás vagy a kimeneti szélesség csökkentése szükséges.
- A munkafájl az előzményeket is megőrzi, ezért a sok nagy képváltozat
  növeli a méretét. A natív JSON-mentés 256 MiB-os korlátját, illetve az
  OMI-csomag teljes és részenkénti korlátait az export ellenőrzi;
  ezek a forrásképenkénti korlátok mellett is érvényesek.
- Az átlátszóság megmarad; a ferde forgatás üres sarkai átlátszóak.
- A képre helyezett szerkeszthető szövegdobozoknál a geometriai műveletek
  zároltak, hogy a feliratok ne kerüljenek rossz helyre. A színállítások
  továbbra is használhatók. Egyes összetett Word-ábrák saját szerkesztőt igényelnek.
- Az SVG-ábrák és a kutatási hálózatok a meglévő szerkesztőikben kezelhetők.
  A borítók és egyéb kiadványanyagok képei továbbra is a saját felületükön állíthatók.
- A műveletek böngészős RGB-képfeldolgozást használnak. A végleges PNG
  nem őrzi meg automatikusan a forrás ICC-/EXIF-metaadatait, és nem jelent
  független színhelyességi vagy nyomdai megfelelőségi igazolást. Az eredeti
  fájl változatlanul megmarad a munkapéldányban.

## Ellenőrzés fejlesztőknek

Az `image-editing.test.ts` a receptet, méreteket, színműveleteket és
erőforráskorlátokat ellenőrzi. Az `image-editing-portability.test.ts` a mentési,
asset-integritási és kiadványbeli elkülönítést vizsgálja. Az
`e2e/image-editing.spec.ts` tényleges böngészőben ellenőrzi a workert,
a képpontokat, az EXIF-tájolást, a párbeszédablakot, a megszakítást,
a DTP-keretet és a mentés–visszanyitás–export folyamatot.
