# Kódszerkesztő

## Önálló fájl

1. A Stúdió kezdőképernyőjén válaszd a **Kódszerkesztő** gombot. Nyitott kézirat mellett a **Munkaterület → Kódszerkesztő** menüpontból is megnyithatod.
2. Kezdj gépelni, vagy nyiss meg egy helyi szövegfájlt. A fájl kiterjesztése alapján a szerkesztő kiválasztja a nyelvet. A nyelvlistában ezt bármikor módosíthatod.
3. Ellenőrizd a fájlnevet, majd válaszd a **Fájl mentése** gombot. Böngészőben a fájl letöltődik. A Stúdió alkalmazásban a rendszer mentési ablakában választhatsz helyet.

A szerkesztő legfeljebb 2 MiB méretű UTF-8 szövegfájlt nyit meg. Megőrzi a fájl eleji BOM jelölést és az egységes sorvégeket. Vegyes sorvégeknél a mentés egységesít, elsőként a CRLF, majd a CR formátumot választja. A sortördelés kapcsoló csak a képernyőn változtatja meg a hosszú sorok megjelenítését.

A kód szerkesztése helyben történik. Megnyitáskor a kód nem indul el. Az önálló fájlt bezárás előtt mentsd el.

## Kód a kéziratban

1. Kattints a kívánt bekezdésbe, majd válaszd a **Beszúrás → Kódszerkesztő** menüpontot.
2. Írd be vagy nyisd meg a kódot. A **Beszúrás a kéziratba** gomb az aktuális blokk után helyezi el a kódot. Egy üres, önálló bekezdés helyére közvetlenül kerül a kód. A kijelölt szöveg és a jegyzetek megmaradnak.
3. Meglévő kódblokk módosításához kattints rá duplán, vagy helyezd bele a kurzort és nyisd meg a kódszerkesztőt. A **Kódblokk frissítése** megtartja a blokk azonosítóját. A módosítás a kéziratban egy lépésben visszavonható.

A fájlmentés és a kézirat frissítése külön művelet. A beillesztett kód a kézirattal együtt menthető és megosztható. A HTML- és JATS-export megőrzi a behúzásokat. A fájl és a kézirat között nincs automatikus szinkronizálás.

A beszúráshoz szerkeszthető kéziratszöveg és szerkezeti szerkesztési jogosultság szükséges. Ha közben változott a kézirat vagy a jogosultságod, mentsd fájlba a kódot. Nyisd meg újra a megfelelő bekezdésnél a kódszerkesztőt, majd olvasd be a fájlt.

## Helyi futtatás

A nyelvlistában a ▶ jel mutatja, melyik nyelv futtatható. Önálló fájlban és a kéziratból megnyitott kódblokkban is a **Helyi futtatás** gombbal indíthatod a teljes szerkesztőben lévő forrást. Az eredmény és a hibák a **Helyi kimenet** panelen jelennek meg. A **Leállítás** azonnal megszakítja a futtatást. A forrás vagy a nyelv megváltoztatása is leállítja a folyamatot.

| Nyelv | Környezet | Kipróbálható példa |
| --- | --- | --- |
| Python | Python 3.12, a csomagolt standard könyvtárral | `print(sum(range(10)))` |
| JavaScript | QuickJS, konzolos programok | `console.log(6 * 7)` |
| TypeScript | Sucrase és QuickJS, típusellenőrzés nélkül | `const n: number = 42; console.log(n)` |
| Lua | Lua 5.4 | `print(6 * 7)` |
| SQL | SQLite, futásonként új, üres adatbázissal | `SELECT 6 * 7 AS eredmeny;` |

A futtatás önmagában nem változtatja meg a kéziratot. A fájl megnyitása, a kód beszúrása és az exportálás sem indítja el a programot.

### Az eredmény beszúrása a kéziratba

Nyisd meg a kódszerkesztőt egy szerkeszthető kéziratból. Sikeres futtatás után, ha van szöveges kimenet, a **Helyi kimenet** panel két műveletet kínál.

- **Eredmény beszúrása** – Csak a kimenetet illeszti be az aktuális bekezdés vagy kódblokk után. Üres, önálló bekezdés esetén annak helyére kerül. A meglévő forráskód változatlan marad. Ha van mentetlen kódod, a szerkesztő nyitva marad, így fájlba mentheted.
- **Kód és eredmény beszúrása** – Beilleszti a kódot vagy frissíti a megnyitott kódblokkot, majd közvetlenül utána beszúrja az eredményt. A két változtatást együtt vonhatod vissza.

A zöld szegélyű eredményblokk szerkeszthető, megőrzi a sortöréseket és a behúzásokat. A kiírt HTML is szövegként jelenik meg. Az eredmény a kézirattal együtt menthető és megosztható. Újabb futtatáskor a korábban beillesztett eredmények megmaradnak.

A forrás vagy a nyelv módosítása után futtasd újra a kódot. Hibaüzenetet, leállított futásból származó vagy a méretkorlát miatt csonkolt kimenetet a beszúró gombokkal nem lehet közzétenni.

### Erőforrások és adatkezelés

A webes Stúdió szükség esetén a saját statikus fájljai közül tölti le a kiválasztott futtatómotort. A Python motor tömörítés előtt mintegy 26 MB. A böngésző és a hálózat beállításaitól függ, hogy gyorsítótárból vagy hálózatról érkezik. A programot a saját eszközöd hajtja végre egy elkülönített WebAssembly-környezetben, külön munkaszálon. A futtató nem küldi a forráskódot és a kimenetet a szerverre. A kéziratba beillesztett kódra továbbra is a kézirat mentési és megosztási beállításai érvényesek.

- A futtatás feltétele a WebAssembly és a Web Worker támogatása. Ha a motor nem érhető el, a forrás továbbra is szerkeszthető. Szerveroldali futtatásra nincs átváltás.
- A forrás legfeljebb 256 KiB UTF-8 szöveg lehet. Az időkorlát 5 másodperc a motor előkészítése után. A WebAssembly lineáris memóriájának felső határa 64 MiB, a kimeneté 64 KiB.
- A program nem kap hozzáférést a Stúdió felületéhez, a teljes kézirathoz, a készülék fájljaihoz, külső hálózathoz vagy rendszerparancsokhoz. Külső csomagok telepítése és interaktív adatbevitel nem támogatott.
- Csak ellenőrzött forrást indíts el. Minden futtatás friss környezetben kezdődik, az előző futás változói és táblái nem maradnak meg.

## Gyorsbillentyűk

| Művelet | Billentyű |
| --- | --- |
| Helyi futtatás a kódmezőből | Ctrl+Enter |
| Megnyitás, mentés | Ctrl+O, Ctrl+S |
| Keresés és csere | Ctrl+F |
| Visszavonás, ismétlés | Ctrl+Z, Ctrl+Shift+Z |
| Behúzás növelése, csökkentése | Tab, Shift+Tab |

macOS-en a Ctrl helyett a Command billentyű használható. A behúzáshoz két vagy négy szóköz, illetve tabulátor választható.
