# Android 1.0.0 (7901) feltöltése a Google Play éles sávjába

Ez az egyszeri munkafolyamat a `release/android-production-7901` ágon használható. Az ágat ne olvaszd be a főágba. Az [Android Release #401](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52314633314) eredeti aláírt csomagját használja. Újrafordítás és újraaláírás nélkül dolgozik. Az alkalmazás azonosítója `org.openmanuscript.studio`.

## Indítás

1. Nyisd meg az [Android Release](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/workflows/android-release.yml) oldalt, és válaszd a **Run workflow** lehetőséget.
2. A **Use workflow from** mezőben válaszd a `release/android-production-7901` ágat. Várd meg, amíg a sávok között megjelenik a `verify_only` és a `production`. Ha `internal`, `alpha` vagy `beta` látszik, ne indítsd el.
3. Az ellenőrzéshez hagyd meg az alapértékeket. Az éles feltöltéshez előbb nézd át a Play Console **Publishing overview** lapján az összes függő változtatást és a jelenlegi kiadásokat. Az automatikus beküldés más függő változtatásokat is érinthet. Ha ezek között jóvá nem hagyott változtatás van, állj meg.
4. Állítsd be a kívánt oszlop értékeit, majd kattints a lenti **Run workflow** gombra. A korábbi futások **Re-run jobs** gombja le van tiltva a folyamat ellenőrzéseiben.

| Mező | Ellenőrzés | Éles feltöltés és automatikus beküldés | Éles feltöltés halasztott felülvizsgálattal |
| --- | --- | --- | --- |
| `publish_to_play` | kikapcsolva | bekapcsolva | bekapcsolva |
| `play_track` | `verify_only` | `production` | `production` |
| `play_review` | `choose_if_uploading` | `automatic` | `play_console` |

Az ellenőrzés a GitHub-adatokat, a csomagot, az aláírást és a nyilvános App Links beállítást vizsgálja. A Google Play API-t kizárólag éles indításkor hívja meg. A hitelesítő adat a meglévő `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`. Az éles sáv kezeléséhez a szolgáltatásfióknak külön jogosultság kell az alkalmazásban.

Mindkét éles beállítás a teljes éles célközönségre vonatkozik (`completed`, 100%). Az országlistát, az áruházi adatlapot és a tesztsávokat a folyamat érintetlenül hagyja. A `play_console` mód csak akkor használható, ha a Google engedi a halasztást. Az RC15 esetében a Google elutasította ezt a módot. A folyamat nem vált át automatikusan másik módra.

## Mit kell ellenőrizni a futás után?

A **Summary** lapon külön megjelenik a csomag ellenőrzése, a Google Play válasza és a véglegesítés utáni állapot, ha már lekérdezhető. A fájl átvétele és a módosítás elfogadása két külön lépés. A nyilvános elérhetőséget a Play Console **Production** lapján ellenőrizd a `7901` verziókóddal. Halasztás vagy kézi közzététel esetén a jóváhagyott változtatásokat a **Publishing overview** lapon kell továbbítani.

- A folyamat megáll függő éles kiadás, részleges bevezetés, több megőrzendő verzió vagy újabb verziókód esetén. A véglegesítés `ERROR_IF_IN_REVIEW` beállítással történik, hogy ne szakítson meg aktív felülvizsgálatot.
- A már feltöltött 7901-es csomag csak egyező SHA-256 lenyomattal használható. Ha az éles kiadás már tartalmazza a 7901-et, a folyamat megáll.
- HTTP 403 esetén ellenőrizd a szolgáltatásfiók alkalmazáshoz tartozó jogosultságait. Megszakadt vagy bizonytalan véglegesítés után először a Play Console-ban ellenőrizd az állapotot. Új futást csak akkor indíts, ha a korábbi kísérlet nem vezetett beküldéshez.
- Ne szerkeszd párhuzamosan az alkalmazást a Play Console-ban. A GitHub és a Google Play egymástól független rendszerek.

## Rögzített azonosítók

| Tétel | Érték |
| --- | --- |
| Címke és forrás | `v1.0.0` · `43a6f6363984c995edee4d226112ac8c0cc394f7` |
| GitHub-futtatás és archívum | `52314633314` · `18060231295` |
| Archívum lejárata a létrehozáskor | 2027. január 27. 14:50 UTC |
| Archívum SHA-256 | `acc3823c0a531398e8198e63d5dc77347a349a4072db56a86256fbfce74141e7` |
| AAB az archívumon belül | `artifacts/play/app-universal-release.aab` |
| AAB SHA-256 | `577c8a03f4afe9bedc5d4d6bc90bf153a76e448e2899d4a2b8947cb9a5993c82` |

A lejárt vagy hiányzó archívumot a folyamat nem helyettesíti másik összeállítással.
