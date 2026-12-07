# Oldalstílusok és szakaszonkénti futó fejlécek

Elérés: **Munkaterület → Kiadványszerkesztés → Oldalstílusok és szakaszfejlécek**.

## Oldalpáros tördelés

A **Kiadványszerkesztő → Nyomtatási oldal → Oldalpáros elrendezés** kapcsolóval
választható az oldalpáros munkanézet. Az első oldal önálló páratlan jobb oldal;
utána páros bal és páratlan jobb oldalak alkotnak egy oldalpárt (1; 2–3; 4–5).
Páros kezdőoldalszám megadásakor a következő páratlan szám lesz a kezdőoldal.
A nyitóoldal bal oldalán nincs üres dokumentumoldal: az a munkaterület része.

A nagyítás az egész oldalpár szélességéhez igazítható. A bekezdések,
táblázatsorok és lábjegyzetek a megfelelő oldalon folytatódnak, a szakaszonkénti
fejlécek és az egyedi oldalstílusok ugyanúgy érvényesülnek. Eltérő méretű
oldalstílusok a közös gerinchez igazodnak. A keretalapú nézet is oldalpáros lesz.
A belső/külső margók váltakozását a **Tükrözött margók** beállítás szabályozza.

A kapcsoló a kiadványstílus része: OMI-mentés és újrafelhasználható sablon is
megőrzi. Az IDML-export átadja az oldalpáros dokumentumbeállítást. A nyomdai
PDF továbbra is különálló, olvasási sorrendű oldalakat tartalmaz; az oldalpáros
munkanézet nem nyomdai kilövés. Kikapcsolva visszatér az egymás alatti nézet.

## Egyháztörténeti Szemle: egy folyóiratszám előkészítése

1. A tanulmányokat önálló felső szintű szakaszként kezeld. Az alszakaszok a
   tanulmány oldalstílusát és fejlécét öröklik, amíg saját beállítást nem kapnak.
2. A **Mentett oldalstílusok** részben mentsd el az aktuális oldalbeállításokat,
   majd adj beszédes nevet: például „Tanulmány”, „Nyitóoldal” vagy „Képmelléklet”.
   Beállítható az oldalméret, a négy margó, a kötésmargó, a kifutó, a tükrözés és
   a vágójel. A méretek mm-ben, pontban vagy picában adhatók meg a közös
   mértékegység-választó szerint.
3. A **Szakasz beállításai** részben válaszd ki a tanulmányt és szükség esetén
   az oldalstílusát. Kapcsold be az **Egyéni futó fejléc használata a szakaszban**
   lehetőséget. A fejlécben közvetlenül megadható a szerző neve vagy a rövid cím.
4. A páros és páratlan oldalak bal/jobb fejlécmezői külön szerkeszthetők.
   A **Fejléc a szakasz első oldalán is** kapcsolóval dönthetsz a nyitóoldalról.
   A fejléc betűmérete és az alatta húzott vonal is beállítható.
5. Példa: páros oldal bal mezője `{{pageNumber}}`, jobb mezője a szerző neve;
   páratlan oldal bal mezője `{{shortSectionTitle}}`, jobb mezője
   `{{pageNumber}}`. A `{{sectionTitle}}` a szakasz címe, az
   `{{articleTitle}}` a teljes dokumentum címe. További mezők:
   `{{shortArticleTitle}}`, `{{journalTitle}}`, `{{volume}}`, `{{issue}}`,
   `{{year}}`.
6. Egyetlen nyitóoldalhoz válaszd a „Nyitóoldal” mentett stílust, és a **Stílus
   alkalmazása oldalakra** részben írd ugyanazt az oldalszámot a kezdő és záró
   mezőbe. Egy összefüggő oldaltartomány is megadható.

Az egyedi fejlécet vagy oldalstílust kapó szakasz új oldalon kezdődik. A szakasz
beállításai a szöveggel együtt mozognak. Az oldalszámhoz rendelt kivétel viszont
az adott nyomtatott oldalszámon marad akkor is, ha változik a szöveg terjedelme.
A számozás a belív kezdő oldalszámából indul; a borító és az előzékoldalak nem
számítanak bele az oldal-hozzárendelésbe.

## Elsőbbség, mentés és törlés

Az egyedi oldal-hozzárendelés felülírja a szakasz beállításait, beleértve a mentett
stílus fejlécét is. Átfedő tartományoknál a később alkalmazott hozzárendelés nyer.
Eltávolításakor újra a szakasz vagy a kiadvány alapbeállítása érvényesül.

A mentett oldalstílus módosítása minden hozzá rendelt oldalt frissít. Másolással
független stílus készíthető. Törléskor megszűnnek az adott stílus hozzárendelései;
a külön megadott szakaszfejlécek megmaradnak.

A munkapéldány az OMI-fájlban és a verziótörténetben is megőrzi az oldalstílusokat,
a szakaszfejléceket és az oldal-hozzárendeléseket. Egy új kiadványhoz készített
újrafelhasználható sablon a mentett oldalstílusokat viszi tovább, az előző szám
szakaszazonosítóit és oldalszámhoz kötött kivételeit nem.

## Nyomdai ellenőrzés

A végső ellenőrzést a Stúdió által készített PDF-ben végezd. Az élő szerkesztő
oldalszáma becslés: ha egy bekezdés eltérő szélességű szövegtükrök között folytatódik,
az előnézet a bekezdés kezdő szélességét tartja meg. A PDF minden oldalon a tényleges
szövegtükörre tördeli a tartalmat. Az egyszerű böngészős nyomtatás nem feltétlenül
ismeri a szakaszkezdő oldalakhoz és az egyedi oldalszámokhoz szükséges tördelési
szabályokat. A folyamatos HTML-nézetet az oldalstílusok nem darabolják oldalakra.


## Szövegigazítás és elválasztás

A nyomtatási nézetben balra, középre, jobbra és sorkizártan igazítható a szöveg,
a belív szövegkereteiben és a borító/címnegyed kereteiben is. A sorkizárás a
kimért sor szabad helyét a szóközök között osztja el; a bekezdés utolsó sora és
a kézi sortöréssel lezárt sor nem lesz széthúzva. A HTML5-nézet három igazítási
módot mutat (balra, középre, jobbra); a nyomtatási sorkizárás HTML-ben balra
igazításként jelenik meg, a mentett nyomtatási stílus módosítása nélkül.

A kereteknél az elválasztás alapértelmezetten a dokumentum nyelvét követi. A
közös vagy helyi keretstílusban külön **Szöveg nyelve** is megadható, például
`hu-HU`, `en-GB` vagy `de-DE`. Az **Elválasztás** kapcsolóval kikapcsolható.
Csak a használt nyelvek mintái töltődnek be. A megjelenő elválasztójel helye
és szélessége része a tördelési számításnak, de a mentett szövegbe nem kerül
bele: a forrásszöveg és a keretek közötti folytatás sértetlen marad.

Az előnézet és a keretes nyomtatási export ugyanazt a tördelést használja.
Az ismeretlen nyelvekhez nem talál ki elválasztási pontokat. A folyószöveges
PDF-export a bekezdésstílus nyelvét, az egyes szövegrészek nyelvjelölését és az
elválasztás kikapcsolását is figyelembe veszi.
## A szöveg szerepéhez kötött stílusok

A **Bekezdésstílusok** panelen a törzsszöveg, cím, alcím, szerző, mottó,
absztrakt, kulcsszavak, címsorok, idézet, jegyzet, hivatkozás, jegyzetbeli
hivatkozás, irodalomjegyzék és feliratok külön stílusként szerkeszthetők.
A rendszer a kézirat megfelelő elemeire automatikusan alkalmazza ezeket,
az előnézetben és a HTML/PDF exportban is. Az alapstílusok neve a felület
nyelvét követi; átnevezés után az egyéni név marad meg.

Az **Új bekezdésstílus** és a **Másolat készítése** művelet egyéni stílust
hoz létre, amely az **Alapja** mezőben kiválasztott stílust örökli. A másolat
nem veszi át az eredeti stílus automatikus szerepkörét. A beépített
szövegelemstílusok módosíthatók és átnevezhetők, az egyéni stílusok törölhetők.
A korábbi mentések egyéni nevei, tulajdonságai és hozzárendelései megmaradnak.

A **Speciális karakterformázás → Nyelv** mezőben egy stílus saját nyelve
adható meg, például `hu-HU`, `de-DE` vagy `la`. Üresen az alapstílus, majd a
kézirat nyelve érvényesül. A nyomtatott elválasztás ezt a nyelvet használja;
a szövegben külön megjelölt nyelvek továbbra is elsőbbséget élveznek.

A **Méret** és **Sortávolság** mező legördülő javaslataiból szokásos
pontérték választható, vagy közvetlenül beírható egyéni érték, például
`10,7 pt` betűméret és `13,2 pt` sortávolság. A pontérték a sorok alapvonalai
közötti távolságot jelenti. Ugyanez a vezérlő a szövegkereteknél és a borító
szövegeinél is elérhető.

A **Hivatkozás a jegyzetben** a **Hivatkozás** karakterformázását örökli;
a nem megadott értékek a környező jegyzet betűformázását követik. Itt az első
és az ismételt hivatkozás hivatkozási formátuma külön is felülírható.
Az **Öröklés a hivatkozási beállításokból** visszaállítja a publikációs profil
beállítását. Ezek a módosítások a megjelenítést érintik, a hivatkozási rekordok
és a jegyzetek eredeti szövege megmarad.

## Tanulmány- és oldalfüggő shortcode-ok

Az **Oldalstílusok és szakaszfejlécek** páros és páratlan élőfejmezőiben használható: `[omi:article-doi]` (tanulmány DOI-ja), `[omi:article-title]` (címe), `[omi:short-article-title]` (rövidített címe), `[omi:article-authors]` (szerzői), `[omi:page-number]` (nyomtatott oldalszám). Az alszakasz a befoglaló tanulmány adatait kapja. A lapszám DOI-ja nem helyettesíti a tanulmány DOI-ját. Példa: páros bal `[omi:page-number]`, páros jobb `[omi:article-authors]`, páratlan bal `[omi:short-article-title]`, páratlan jobb `[omi:page-number]`. Egy oldalon több tanulmány esetén az oldal szakaszkörnyezete számít; egyértelmű élőfejhez kezdjen minden tanulmányt új oldalon. A mezők a belív futó fejlécében használhatók, nem a borítóban; a folyamatos HTML nem tartalmaz fizikai élőfejet. Ellenőrizze a végleges PDF-et. A fejlesztés nem oszt ki DOI-t és nem alakítja át a láblécet.
