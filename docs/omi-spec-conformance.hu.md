# A Stúdió és az OMI-SPEC összehangolása

Az **OMI-SPEC change review** minden ágra feltöltéskor, PR nyitásakor
és frissítésekor lefut. Kézzel is indítható. Az összegzés a GitHub Actions
futásánál található. Az `omi-spec-impact` csomag tartalmazza a JSON-jelentést.

1. Nézd át a közvetlen találatokat és a megjelölt függőségeket.
2. Ellenőrizd a besorolatlan fájlokat és az ismeretlen hivatkozásokat is.
   Ha egy fejlesztés szerződést érint, a kódban, a tesztben vagy a dokumentációban
   hivatkozz a specifikáció vagy a követelmény pontos azonosítójára.
3. Ellenőrizd, hogy a követelmény, a séma, a példa és a teszt ugyanazt írja-e le.
   A fájlnevek alapján kapott jelzés tévedhet. A tesztfájl módosítása önmagában
   nem igazolja a megfelelést.

Az OMI tárban a [közös elemző](https://github.com/open-manuscript-initiative/omi/blob/main/scripts/studio-spec-impact.mjs)
az aktuális nyilvántartást használja. A Stúdió főágának minden új lépését
feldolgozza, és az OMI tesztjei után külön PR-ban frissíti a honlap
[állapotmátrixát](https://openmanuscript.org/hu/docs/governance/implementation-status-matrix/#studio-changes).
A főágak összeolvasztása és a normatív döntés a karbantartó feladata.

Az OMI óránként kétszer ellenőrzi a főágat. Ehhez a Stúdióban nem kell
titkot beállítani. Az azonnali indításhoz opcionálisan megadható a Stúdió
`OMI_SPEC_DISPATCH_TOKEN` titka, kizárólag az OMI tár Actions írási jogával.
Ezt csak a főág sikeres ellenőrzését követő értesítés használja.
Az ütemezett ellenőrzés akkor is lefut, ha az értesítés kimaradt.
