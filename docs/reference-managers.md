# Reference-manager integrations

Open Manuscript Studio keeps bibliographic records in the portable OMI
manuscript model. External reference managers are adapters around that model;
they are not authoritative stores for the manuscript itself.

## Supported integration paths

| Source | Connection | Current direction |
| --- | --- | --- |
| Zotero personal library | Personal Zotero Web API key | Read/search/import/refresh into OMI |
| Mendeley personal library | OAuth 2.0 authorization code | Read/search/import/refresh into OMI |
| ReadCube (Papers) | Local CSV, RIS or BibTeX file | Search and import selected records, export RIS |
| ReadCube Enterprise (Preview) | Server-configured HTTPS JSON API, per-user key | Review additions and updates from the library into OMI |
| RIS file | File import | Import into OMI |
| BibTeX file | File import | Import into OMI |
| CSL JSON file | File import | Import into OMI |

RIS, BibTeX, and CSL JSON provide an interoperability bridge for other
reference managers that can export one of these common formats. This keeps the
Studio core independent from vendor-specific desktop databases and private
file layouts.

## Security and ownership boundary

Reference-manager connections belong to the signed-in user's personal
integration profile.

Studio does not ask for a Zotero or Mendeley password.

- Zotero personal API keys are stored as encrypted integration secrets.
- Mendeley access and refresh tokens are encrypted server-side.
- Encryption uses the deployment's `INTEGRATION_MASTER_KEY`.
- Reference-manager integrations currently declare only
  `references.read`.
- Import and refresh do not write back to the external Zotero or Mendeley
  library.

The OMI bibliographic record remains the object cited by the manuscript.
Provider IDs are retained only as external source identifiers.

## Zotero

The current Zotero connector targets the user's personal library.

1. In Zotero account settings, create an API key with permission to read the
   personal library.
2. In Studio open **Integrations → Zotero**.
3. Paste the personal API key and save the connection.
4. Use **References** to search the connected Zotero library.

The key is sent to Zotero in the `Zotero-API-Key` header and Studio pins the
Zotero Web API version header to version 3. It is never appended to a URL.

A Zotero record imported into OMI retains its Zotero item key. Opening that OMI
record later exposes **Refresh from Zotero**. Refresh loads the current external
metadata into the editor but does not change the manuscript until the user
presses **Save**.

## Mendeley

Mendeley requires a server-side OAuth application. Configure:

```dotenv
MENDELEY_CLIENT_ID=...
MENDELEY_CLIENT_SECRET=...
MENDELEY_REDIRECT_URI=https://studio.example.org/api/integrations/mendeley/oauth/callback
```

The redirect URI must match the URI registered for the Mendeley application
exactly.

In Studio, choose **Integrations → Mendeley → Connect Mendeley**. The provider
authorization page is opened outside the Studio editor. The server exchanges
the returned authorization code and stores the encrypted token set. Expired
access tokens are refreshed using the stored refresh token.

An imported Mendeley document retains its external document ID and can later
be refreshed from the bibliographic record editor without changing the stable
OMI record ID.

## ReadCube (Papers)

1. In ReadCube, open the menu next to a library or list and choose **Export to**.
   Save a UTF-8 CSV, RIS or BibTeX file up to 16 MiB. Prefer RIS or BibTeX
   when a CSV contains ambiguous author names.
2. In Studio open **References → ReadCube** or **Integrations → ReadCube**.
   Choose **Open ReadCube file**. Search by author, title, year or identifier.
   Search ignores case and accents. A CSV with a supported HTTPS **Library URL**
   can also open the original item from the preview.
3. Review the results and select individual entries or a page of up to 50.
   Selections carry across searches and pages. **Add to manuscript** imports
   the selection as ordinary reference records. Existing DOI matches are
   skipped. Review works without DOIs before repeating an import.
4. To transfer references back, select **All manuscript references** or
   **Bibliography only** (cited works plus explicitly included entries).
   Choose **Export RIS** and import the saved file into the desired ReadCube list.

The file stays on the device. Closing the file discards the preview.
Selected records follow the manuscript's normal saving and sharing rules.
CSV requires a title column. Separate multiple authors or editors with
semicolons or vertical bars. Use commas within a name for family name first.
CSV private library links, PDF links, notes and attachments are excluded from
the manuscript. RIS export transfers bibliographic metadata only. Some types
share a RIS code, for example dissertations and theses.

No API credentials or account connection are needed. To see library changes,
open a fresh export. This does not update existing records automatically.

ReadCube help covers [CSV export](https://about.readcube.com/help-center/csv-import-export-in-readcube/)
and [RIS import](https://about.readcube.com/help-center/import-by-use-of-ris-file-from-external-database-with-pdfs-and-without-pdfs/).

## ReadCube Enterprise API

**Preview:** the Enterprise mapping has synthetic test coverage only. A real licensed endpoint and native-device acceptance are required before Stable promotion. Local ReadCube file exchange is independent.

The canonical API is `/api/v1/integrations/readcube/enterprise` (GET), with POST `/grant` and `/sync`. The unversioned paths remain shared-handler aliases; both require the same one-use grant for sync. Deploy the API and updated clients together: clients without the grant exchange cannot sync. Each grant expires after 60 seconds and is scoped to the authenticated user, configured endpoint, current personal connection state and connect/refresh operation. No manuscript data or credentials are sent when requesting a grant. Grants are process-local and fail closed on restart or routing to a different process; multi-instance deployment needs shared atomic grant storage. There is no automatic replay. The API records a content-free library-pull audit event; credentials, titles, provider IDs and response bodies are excluded.

Studio supports an optional, user-initiated pull from one library endpoint per
Studio server. It is independent of the file workflow above. There is no
background job, automatic deletion or remote write. **Check for changes**
retrieves a fresh snapshot and builds a proposed change list locally.
[ReadCube lists API access as an Enterprise feature](https://about.readcube.com/help-center/minimum-number-of-seats-for-readcube/).
Obtain the contract for the licensed institutional endpoint from the provider.
The example below describes Studio's configuration format only. It has been
tested with synthetic responses and is not a verified ReadCube API URL or schema.

### Server setup

Set `READCUBE_ENTERPRISE_PROFILE` to a single JSON object in the server
environment and restart the API service. An absent or invalid profile disables
the connector. The usual `INTEGRATION_MASTER_KEY` must be configured. No
database migration is required. Never put personal credentials into the profile.

```dotenv
READCUBE_ENTERPRISE_PROFILE='{"url":"https://library.example.org/records","auth":"bearer","items":"data.entries","fields":{"id":"key","title":"work.title","author":"writers","DOI":"doi","issued":"year"},"types":{"journal":"article-journal"},"pagination":{"next":"next","param":"cursor"}}'
```

This example maps a response shaped like the following.

```json
{"data":{"entries":[{"key":"r1","work":{"title":"Example"},"writers":[{"firstName":"Ada","lastName":"Example"}],"doi":"10.1000/example","year":2026,"type":"journal"}]},"next":null}
```

| Setting | Meaning |
| --- | --- |
| `url` | Operator-approved HTTPS GET endpoint for the licensed library or an institution-controlled adapter. Keep the scope fixed. Never include secrets. |
| `auth` | `bearer` sends the user's token in Authorization. `x-api-key` sends it in X-API-Key. |
| `items` | Dot path from the JSON root to the array. Omit for a root array. |
| `fields` | CSL target keys mapped to dot paths within each item. Unmapped keys use their CSL names. Stable unique `id` and `title` are required. |
| `types` | Optional mapping from returned type names to CSL types such as `article-journal`, `book` or `chapter`. |
| `pagination` | For cursor pagination, `next` selects the next opaque token from each response and `param` names its query parameter. A missing, empty, null or false value ends the snapshot. Omit only for a complete single-response library. |

Optional fields include subtitle, author, editor, translator, issued, container-title,
publisher, publisher-place, volume, issue, page, language, DOI, ISBN, ISSN, PMID,
PMCID and URL. Names may be literal strings or arrays of CSL name objects.
The adapter accepts scalar years or CSL dates. It ignores unlisted fields.
If the licensed service uses another protocol, for example client credentials,
GraphQL or offset pagination, supply a compatible institutional adapter.
Do not use a web session cookie or a shared institutional administrator key.

The server pins public DNS answers for the HTTPS connection, refuses redirects,
and treats a cursor only as a query value. Each request is limited to 30 seconds,
50 pages, 10,000 records and 16 MiB total. Invalid records, duplicate source IDs,
repeated cursors and upstream failures abort the pull before presenting a preview.
The service processes metadata in memory. Configure proxy and application logs
to exclude request bodies. The user's key is encrypted after a successful pull
and bound to the exact endpoint and authentication mode. Changing either
requires reconnecting. The provider enforces the user's Enterprise entitlement.

### User workflow and acceptance check

1. Open **References → ReadCube → ReadCube Enterprise API** or the same panel
   in **Integrations**. Verify the displayed host and enter the personal
   read-only credential. Choose **Connect and fetch**.
2. With a small test library, compare the number of items and a record from
   the final page. Check titles, names, publication years and DOIs before
   enabling the endpoint for general use.
3. Review new and changed records and select the changes to apply. An opaque
   source identifier links each imported record to that user's library.
   An exact DOI can link an existing unlinked record on approval. Conflicting
   identifiers are blocked. Existing citation targets and absent local fields
   are retained. The preview expires if manuscript references change.
4. Choose **Check for changes** again. Unchanged items should not reappear as
   new. Edit one test record in ReadCube, repeat the pull and check that
   the update keeps its manuscript citation links.
5. **Disconnect** deletes the stored connection. Approved manuscript references
   remain. Revoke the credential separately at the issuer if necessary.

Run `npm --prefix server run test:readcube` after generating the Prisma clients.
The browser coverage is in `e2e/readcube.spec.ts`.

## RIS, BibTeX, and CSL JSON

Open **References → Import library** and select one of:

- `.ris`
- `.bib` or `.bibtex`
- `.json` or `.csljson` containing CSL JSON

Studio maps supported metadata to OMI bibliographic records and keeps source
keys where the format supplies them.

Bulk import performs conservative duplicate detection. A record is skipped
when its ID or normalized DOI already exists. Similar titles, creators and
dates alone are insufficient to discard a record.

Malformed or untitled entries are reported as import warnings rather than
being inserted as invalid bibliographic objects.

## Zotero and Mendeley refresh semantics

Refresh is intentionally **review-before-save**.

1. Studio resolves the external provider identifier stored on the OMI record.
2. The server fetches that exact provider record with the user's connection.
3. Fresh metadata is mapped to an editable OMI draft.
4. The stable OMI record ID is retained, so existing citation targets remain
   valid.
5. Locally managed identifiers that are outside the provider-managed set are
   retained.
6. The manuscript changes only after the user reviews the draft and saves it.

Provider-managed DOI/ISBN/ISSN/PMID/arXiv values can therefore follow the
external source without breaking manuscript citation identity.

## Deliberate limitations

The current direct Zotero connector is for personal libraries; group-library
selection is not yet exposed.

The Mendeley search adapter currently works against the user's document
collection and is optimized for interactive lookup rather than mirroring the
entire remote library.

Two-way synchronization is intentionally not enabled. External-library writes
would require a separate permission and conflict-resolution model and must not
be implied by the current `references.read` scope.
