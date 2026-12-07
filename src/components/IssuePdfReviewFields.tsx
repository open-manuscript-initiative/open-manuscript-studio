import { getCatalogSurface } from '../i18n/catalogSurface';
import { createIssuePdfReviewRows, type IssuePdfReviewRow } from '../model/issuePdfReview';
import type { IssuePdfRangeProposal } from '../model/issuePdfPageRanges';
import './IssuePdfRangeReviewPanel.css';

const labels = {
  hu: { title: 'Tanulmányonkénti PDF-export', help: 'Készítse el a végleges lapszám PDF-jét. Töltse le és ellenőrizze minden tanulmány első és utolsó fizikai oldalát, beleértve a jegyzeteket, képeket és hivatkozásokat. Ezek nem a nyomtatott oldalszámok.', prepare: 'Lapszám renderelése és vizsgálata', preparing: 'PDF előkészítése…', download: 'Teljes PDF letöltése ellenőrzéshez', pages: 'Fizikai oldalak száma', first: 'Első PDF-oldal', last: 'Utolsó PDF-oldal', review: 'Ellenőriztem a teljes tanulmányt', uncertain: 'Kézi ellenőrzés szükséges', proposed: 'Automatikus javaslat', extract: 'Jóváhagyott PDF-ek elkészítése', extracting: 'PDF-ek kivágása…', stale: 'A dokumentum, stílus vagy szerver megváltozott. Készítse el újra a PDF-et.', invalid: 'Minden tartomány legyen jóváhagyott, érvényes, sorrendben és átfedésmentesen.', ready: 'Az önálló PDF-ek elkészültek.', save: 'PDF letöltése' },
  en: { title: 'Individual study PDFs', help: 'Render the final issue PDF. Download and check the first and last physical page of every study, including notes, images and references. These are not printed page labels.', prepare: 'Render and inspect issue', preparing: 'Preparing PDF…', download: 'Download full PDF for review', pages: 'Physical page count', first: 'First PDF page', last: 'Last PDF page', review: 'I checked the entire study', uncertain: 'Manual review needed', proposed: 'Suggested range', extract: 'Build approved study PDFs', extracting: 'Extracting PDFs…', stale: 'The document, style or server changed. Render the PDF again.', invalid: 'Approve every valid, ordered and non-overlapping range.', ready: 'Individual PDFs are ready.', save: 'Download PDF' },
  de: { title: 'Einzelne Beitrags-PDFs', help: 'Erstellen Sie das endgültige PDF der Ausgabe. Laden Sie es herunter und prüfen Sie die erste und letzte physische Seite jedes Beitrags einschließlich Anmerkungen, Bildern und Literatur. Dies sind keine gedruckten Seitenzahlen.', prepare: 'Ausgabe rendern und prüfen', preparing: 'PDF wird vorbereitet…', download: 'Gesamtes PDF zur Prüfung herunterladen', pages: 'Physische Seitenzahl', first: 'Erste PDF-Seite', last: 'Letzte PDF-Seite', review: 'Gesamten Beitrag geprüft', uncertain: 'Manuelle Prüfung erforderlich', proposed: 'Vorgeschlagener Bereich', extract: 'Bestätigte Beitrags-PDFs erstellen', extracting: 'PDFs werden extrahiert…', stale: 'Dokument, Stil oder Server wurde geändert. PDF erneut erstellen.', invalid: 'Alle gültigen, geordneten und überschneidungsfreien Bereiche bestätigen.', ready: 'Einzelne PDFs sind bereit.', save: 'PDF herunterladen' },
} as const;


export const issuePdfReviewLabels = labels;
type ReviewFieldCopy = { first:string; last:string; review:string; uncertain:string; proposed:string };
type ReviewFieldsProps = {
  copy: ReviewFieldCopy; pageCount:number; proposals:readonly IssuePdfRangeProposal[]; rows:readonly IssuePdfReviewRow[];
} & ({ mode:'live'; disabled:boolean; edit:(id:string,field:'first'|'last',value:string)=>void; confirm:(id:string,value:boolean)=>void } | {mode:'preview'});

export function IssuePdfReviewFields(props:ReviewFieldsProps) {
  const {copy,pageCount,proposals,rows}=props;
  const disabled=props.mode==='preview'||props.disabled;
  const edit=(id:string,field:'first'|'last',value:string)=>{if(props.mode==='live'&&!props.disabled)props.edit(id,field,value);};
  const confirm=(id:string,value:boolean)=>{if(props.mode==='live'&&!props.disabled)props.confirm(id,value);};
  return (
      <fieldset disabled={disabled}>
        {proposals.map((proposal, index) => {
          const row = rows[index];
          if (!row) return null;
          return <article key={proposal.rootSectionId} className="issue-pdf-review-row">
            <strong>{index + 1}. {proposal.title}</strong>
            <small>{proposal.problem ? copy.uncertain : copy.proposed}</small>
            <div className="issue-pdf-review-fields">
              <label>{copy.first}<input type="number" inputMode="numeric" min={1} max={pageCount} step={1}
                value={row.first} onChange={event => edit(row.rootSectionId, 'first', event.target.value)} /></label>
              <label>{copy.last}<input type="number" inputMode="numeric" min={1} max={pageCount} step={1}
                value={row.last} onChange={event => edit(row.rootSectionId, 'last', event.target.value)} /></label>
            </div>
            <label><input type="checkbox" checked={row.reviewed} onChange={event => confirm(row.rootSectionId, event.target.checked)} /> {copy.review}</label>
          </article>;
        })}
      </fieldset>
  );
}

export function IssuePublishingWorkspacePreview({locale}:{locale:string}) {
  const lang=locale.toLowerCase().split('-')[0];
  const copy=getCatalogSurface(lang, 'interface', 'issuePdfReviewFieldsLabels') ?? labels[lang as keyof typeof labels]??labels.en;
  const titles=lang==='hu'?['Mintatanulmány A','Mintatanulmány B']:lang==='de'?['Beispielbeitrag A','Beispielbeitrag B']:['Sample study A','Sample study B'];
  const proposals:IssuePdfRangeProposal[]=[
    {rootSectionId:'sample-a',title:titles[0]!,firstPage:3,lastPage:12,requiresReview:true},
    {rootSectionId:'sample-b',title:titles[1]!,firstPage:13,lastPage:22,requiresReview:true},
  ];
  return <section className="issue-pdf-review" data-service-workspace="publisher" aria-label={copy.title}>
    <h4>{copy.title}</h4><p>{copy.help}</p>
    <button type="button" disabled>{copy.prepare}</button>
    <p>{copy.pages}: 24</p>
    <button type="button" disabled>{copy.download}</button>
    <IssuePdfReviewFields mode="preview" copy={copy} pageCount={24} proposals={proposals} rows={createIssuePdfReviewRows(proposals)}/>
    <p>{copy.invalid}</p><button type="button" disabled>{copy.extract}</button>
  </section>;
}
