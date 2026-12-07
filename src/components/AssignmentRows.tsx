import { getCatalogSurface } from '../i18n/catalogSurface';
import type { ReactNode } from 'react';
import type { OjsAssignmentSummary, OjsAssignmentType } from '../services/ojsAssignmentApi';


function roleLabel(type: OjsAssignmentType, copy: ReturnType<typeof getCopy>): string {
  if (type === 'scientific_review') return copy.scientific;
  if (type === 'language_review') return copy.language;
  return copy.translation;
}

export function getCopy(locale: string) {
  const catalogCopy = getCatalogSurface(locale, 'interface', 'assignmentRows');
  if (catalogCopy) return catalogCopy;

  if (locale === 'hu') return {
    title: 'Közreműködők és megbízások', editorDescription: 'A kézirathoz tudományos lektort, nyelvi lektort vagy fordítót rendelhet. Az OJS lektorai automatikusan megjelennek a választható személyek között.', authorDescription: 'A szerző a nyelvi lektort és a fordítót láthatja. A tudományos lektor személyazonossága nem jelenik meg.', add: 'Megbízás hozzáadása', ojsCandidates: 'OJS lektorok', person: 'Személy', choose: 'Válasszon személyt', role: 'Szerepkör', scientific: 'Tudományos lektor', language: 'Nyelvi lektor', translation: 'Fordító', sourceLanguage: 'Forrásnyelv', targetLanguage: 'Célnyelv', adding: 'Hozzáadás…', accountHint: 'Ha a kiválasztott személynek még nincs Stúdió-fiókja, a rendszer meghívót küld az OJS-ben használt e-mail-címére.', current: 'Jelenlegi megbízások', empty: 'Nincs megjeleníthető megbízás.', loadError: 'A megbízások nem tölthetők be.', createError: 'A megbízás nem hozható létre.', inviteSent: 'A megbízás létrejött, és a Stúdió-regisztrációs meghívót elküldtük.', inviteFailed: 'A megbízás létrejött, de a meghívó e-mail küldése nem sikerült. Ellenőrizd a Stúdió levelezési beállításait.', assignmentCreated: 'A megbízás létrejött.', registrationPending: 'Stúdió-regisztrációra vár' };
  if (locale === 'de') return {
    title: 'Mitwirkende und Aufträge', editorDescription: 'Sie können wissenschaftliche Gutachter, Sprachlektoren oder Übersetzer zuweisen. OJS-Gutachter werden automatisch als Kandidaten angeboten.', authorDescription: 'Autorinnen und Autoren können Sprachlektor und Übersetzer sehen. Die Identität wissenschaftlicher Gutachter bleibt verborgen.', add: 'Auftrag hinzufügen', ojsCandidates: 'OJS-Gutachter', person: 'Person', choose: 'Person auswählen', role: 'Rolle', scientific: 'Wissenschaftliches Gutachten', language: 'Sprachlektorat', translation: 'Übersetzung', sourceLanguage: 'Ausgangssprache', targetLanguage: 'Zielsprache', adding: 'Wird hinzugefügt…', accountHint: 'Wenn die ausgewählte Person noch kein Studio-Konto hat, wird eine Einladung an ihre OJS-E-Mail-Adresse gesendet.', current: 'Aktuelle Aufträge', empty: 'Keine sichtbaren Aufträge.', loadError: 'Aufträge konnten nicht geladen werden.', createError: 'Auftrag konnte nicht erstellt werden.', inviteSent: 'Der Auftrag wurde erstellt und die Studio-Einladung wurde gesendet.', inviteFailed: 'Der Auftrag wurde erstellt, aber die Einladungs-E-Mail konnte nicht gesendet werden. Prüfen Sie die Studio-Mailkonfiguration.', assignmentCreated: 'Der Auftrag wurde erstellt.', registrationPending: 'Studio-Registrierung ausstehend' };
  return {
    title: 'Participants and assignments', editorDescription: 'Assign a scientific reviewer, language reviewer, or translator. OJS reviewers are automatically available as candidates.', authorDescription: 'Authors can see the language reviewer and translator. Scientific reviewer identity remains hidden.', add: 'Add assignment', ojsCandidates: 'OJS reviewers', person: 'Person', choose: 'Choose a person', role: 'Role', scientific: 'Scientific reviewer', language: 'Language reviewer', translation: 'Translator', sourceLanguage: 'Source language', targetLanguage: 'Target language', adding: 'Adding…', accountHint: 'If the selected person does not yet have a Studio account, an invitation is sent to their OJS e-mail address.', current: 'Current assignments', empty: 'No visible assignments.', loadError: 'Unable to load assignments.', createError: 'Unable to create assignment.', inviteSent: 'The assignment was created and the Studio registration invitation was sent.', inviteFailed: 'The assignment was created, but the invitation e-mail could not be sent. Check the Studio mail configuration.', assignmentCreated: 'The assignment was created.', registrationPending: 'Awaiting Studio registration' };
}

type AssignmentRowsProps={copy:ReturnType<typeof getCopy>; assignments:readonly OjsAssignmentSummary[]} & ({mode:'live';actions:(assignment:OjsAssignmentSummary)=>ReactNode}|{mode:'preview'});

/** Shared assignment list presentation; preview never receives a grant or action handler. */
export function AssignmentRows(props:AssignmentRowsProps){
 const {copy,assignments}=props;
 return assignments.length? <div className="studio-language-preference-list">
   {assignments.map(assignment=>(
              <div className="studio-language-preference" key={assignment.id}>
                <span className="studio-language-preference-copy">
                  <strong>{assignment.reviewer?.fullName ?? assignment.reviewerAlias}</strong>
                  <small>
                    {roleLabel(assignment.assignmentType, copy)} · {assignment.status}
                    {assignment.accountStatus === 'pending' ? ` · ${copy.registrationPending}` : ''}
                  </small>
                </span>
                {props.mode==='live'?props.actions(assignment):null}
                {assignment.assignmentType === 'translation' ? (
                  <code>{assignment.sourceLanguage ?? '?'} → {assignment.targetLanguage ?? '?'}</code>
                ) : null}
              </div>
   ))}
 </div>:<p>{copy.empty}</p>;
}

export function AssignmentReportingWorkspacePreview({locale}:{locale:string}){
 const lang=locale.toLowerCase().split('-')[0]??'en';
 const copy=getCopy(lang);
 const label=lang==='hu'?{article:'Mintatanulmány',report:'Kimutatás exportálása',note:'A bemutató a megbízáslistát szemlélteti. A lapszámonkénti és díjazási összesítés még nem része ennek a felületnek.',alias:'Mintaközreműködő'}:lang==='de'?{article:'Beispielbeitrag',report:'Bericht exportieren',note:'Diese Vorschau zeigt die Auftragsliste. Ausgabenbezogene Abrechnung und Vergütungsübersichten sind hier noch nicht verfügbar.',alias:'Beispielperson'}:{article:'Sample study',report:'Export report',note:'This preview shows the assignment list. Issue-wide and remuneration reporting are not implemented in this workspace yet.',alias:'Sample participant'};
 const assignments:OjsAssignmentSummary[]=[
   {id:'sample-review',assignmentType:'scientific_review',status:'completed',reviewerAlias:label.alias+' A',invitedAt:'',reviewer:null},
   {id:'sample-translation',assignmentType:'translation',status:'submitted',reviewerAlias:label.alias+' B',invitedAt:'',reviewer:null,sourceLanguage:'hu',targetLanguage:'en'},
   {id:'sample-language',assignmentType:'language_review',status:'completed',reviewerAlias:label.alias+' C',invitedAt:'',reviewer:null},
 ];
 return <section data-service-workspace="assignment-reporting">
   <h4>{copy.current}: {label.article}</h4><p>{label.note}</p>
   <AssignmentRows mode="preview" copy={copy} assignments={assignments}/>
   <button type="button" disabled>{label.report}</button>
 </section>;
}
