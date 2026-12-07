# Studio interface translations

The 24 official EU languages and Ukrainian have full catalogs. English is the source language. The maintained locale registry is in `src/i18n/catalogLocales.ts`.

Edit `locale/<language>/studio.po`. Each entry has a stable JSON pointer in `msgctxt`, the English text in `msgid`, and the local translation in `msgstr`. Keep interpolation fields such as `{count}` and publication shortcodes intact. The `interface` section includes publishing and workspace panels. Machine-assisted additions are open to terminology and native-speaker review.

Run `npm run i18n:po:roundtrip` to compile the runtime dictionaries, validate their keys and audit the translations. The Studio loads the selected dictionary on demand. Run `npm run i18n:po:compile -- --all` to include the partial Afrikaans and Catalan catalogs. The platform language selector also lists languages whose dictionaries have not yet been added.
