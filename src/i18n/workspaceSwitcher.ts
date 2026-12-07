import { resolveStudioUiLocale, type StudioUiLocale } from './platformLocales';
import type { WorkspaceId } from '../workspace/registry';

type WorkspaceLabels = readonly [switcher: string, manuscript: string, proofreading: string, publication: string, pending: string];
// Supplemental UI labels follow the same locale registry as the application.
// Stable workspace IDs are never translated.
const labels = {
  af: ['Werkruimte', 'Manuskripredigering', 'Proeflees', 'Publikasieredigering', 'Nog nie geïntegreer nie'],
  am: ['የሥራ ቦታ', 'የጽሑፍ አርትዖት', 'እርማት', 'የሕትመት አርትዖት', 'ገና አልተዋሃደም'],
  bg: ['Работно пространство', 'Редактиране на ръкопис', 'Корекция', 'Оформление на публикация', 'Все още не е интегрирано'],
  ca: ['Espai de treball', 'Edició del manuscrit', 'Correcció de proves', 'Maquetació de publicacions', 'Encara no integrat'],
  cs: ['Pracovní prostor', 'Úpravy rukopisu', 'Korektura', 'Sazba publikace', 'Dosud neintegrováno'],
  da: ['Arbejdsområde', 'Manuskriptredigering', 'Korrektur', 'Publikationslayout', 'Endnu ikke integreret'],
  de: ['Arbeitsbereich', 'Manuskriptbearbeitung', 'Korrektur', 'Publikationslayout', 'Noch nicht integriert'],
  el: ['Χώρος εργασίας', 'Επεξεργασία χειρογράφου', 'Διόρθωση', 'Σελιδοποίηση έκδοσης', 'Δεν έχει ακόμη ενσωματωθεί'],
  en: ['Workspace', 'Manuscript editing', 'Proofreading', 'Publication layout', 'Not yet integrated'],
  es: ['Espacio de trabajo', 'Edición del manuscrito', 'Corrección de pruebas', 'Maquetación de publicaciones', 'Aún no integrado'],
  et: ['Tööala', 'Käsikirja toimetamine', 'Korrektuur', 'Väljaande küljendamine', 'Pole veel integreeritud'],
  fi: ['Työtila', 'Käsikirjoituksen muokkaus', 'Oikoluku', 'Julkaisun taitto', 'Ei vielä integroitu'],
  fil: ['Espasyo ng trabaho', 'Pag-edit ng manuskrito', 'Pagwawasto', 'Layout ng publikasyon', 'Hindi pa naisama'],
  fr: ['Espace de travail', 'Édition du manuscrit', 'Correction des épreuves', 'Mise en page de publication', 'Pas encore intégré'],
  ga: ['Spás oibre', 'Eagarthóireacht lámhscríbhinne', 'Profléamh', 'Leagan amach foilseacháin', 'Gan chomhtháthú fós'],
  he: ['סביבת עבודה', 'עריכת כתב יד', 'הגהה', 'עימוד פרסום', 'טרם שולב'],
  hi: ['कार्यस्थान', 'पांडुलिपि संपादन', 'प्रूफरीडिंग', 'प्रकाशन लेआउट', 'अभी एकीकृत नहीं'],
  hr: ['Radni prostor', 'Uređivanje rukopisa', 'Korektura', 'Prijelom publikacije', 'Još nije integrirano'],
  hu: ['Munkaterület', 'Kéziratszerkesztés', 'Korrektúra', 'Kiadványszerkesztés', 'Még nincs integrálva'],
  id: ['Ruang kerja', 'Penyuntingan naskah', 'Koreksi naskah', 'Tata letak publikasi', 'Belum terintegrasi'],
  is: ['Vinnusvæði', 'Handritsritstjórn', 'Prófarkalestur', 'Umbrot útgáfu', 'Ekki enn samþætt'],
  it: ['Area di lavoro', 'Modifica del manoscritto', 'Correzione di bozze', 'Impaginazione della pubblicazione', 'Non ancora integrato'],
  ja: ['ワークスペース', '原稿編集', '校正', '出版レイアウト', '未統合'],
  ko: ['작업 공간', '원고 편집', '교정', '출판 레이아웃', '아직 통합되지 않음'],
  lt: ['Darbo sritis', 'Rankraščio redagavimas', 'Korektūra', 'Leidinio maketavimas', 'Dar neintegruota'],
  lv: ['Darbvieta', 'Manuskripta rediģēšana', 'Korektūra', 'Izdevuma maketēšana', 'Vēl nav integrēts'],
  ms: ['Ruang kerja', 'Penyuntingan manuskrip', 'Pruf baca', 'Susun atur penerbitan', 'Belum disepadukan'],
  mt: ['Spazju tax-xogħol', 'Editjar tal-manuskritt', 'Qari tal-provi', 'Tqassim tal-pubblikazzjoni', 'Għadu mhux integrat'],
  nl: ['Werkruimte', 'Manuscriptbewerking', 'Proeflezen', 'Publicatieopmaak', 'Nog niet geïntegreerd'],
  no: ['Arbeidsområde', 'Manuskriptredigering', 'Korrektur', 'Publikasjonslayout', 'Ennå ikke integrert'],
  pl: ['Obszar roboczy', 'Edycja rękopisu', 'Korekta', 'Skład publikacji', 'Jeszcze niezintegrowane'],
  pt: ['Área de trabalho', 'Edição do manuscrito', 'Revisão de provas', 'Paginação da publicação', 'Ainda não integrado'],
  ro: ['Spațiu de lucru', 'Editarea manuscrisului', 'Corectură', 'Tehnoredactarea publicației', 'Încă neintegrat'],
  ru: ['Рабочая область', 'Редактирование рукописи', 'Корректура', 'Вёрстка публикации', 'Пока не интегрировано'],
  sk: ['Pracovný priestor', 'Úprava rukopisu', 'Korektúra', 'Sadzba publikácie', 'Zatiaľ neintegrované'],
  sl: ['Delovni prostor', 'Urejanje rokopisa', 'Korektura', 'Prelom publikacije', 'Še ni integrirano'],
  sr: ['Радни простор', 'Уређивање рукописа', 'Коректура', 'Прелом публикације', 'Још није интегрисано'],
  sv: ['Arbetsyta', 'Manuskriptredigering', 'Korrekturläsning', 'Publikationslayout', 'Ännu inte integrerat'],
  sw: ['Eneo la kazi', 'Uhariri wa muswada', 'Usahihishaji', 'Mpangilio wa chapisho', 'Bado haijaunganishwa'],
  th: ['พื้นที่ทำงาน', 'แก้ไขต้นฉบับ', 'พิสูจน์อักษร', 'จัดหน้าสิ่งพิมพ์', 'ยังไม่รวมเข้าด้วยกัน'],
  tr: ['Çalışma alanı', 'Makale düzenleme', 'Düzeltme okuması', 'Yayın mizanpajı', 'Henüz entegre edilmedi'],
  uk: ['Робоча область', 'Редагування рукопису', 'Коректура', 'Верстка публікації', 'Ще не інтегровано'],
  vi: ['Không gian làm việc', 'Biên tập bản thảo', 'Hiệu đính', 'Dàn trang xuất bản', 'Chưa tích hợp'],
  'zh-CN': ['工作区', '稿件编辑', '校对', '出版排版', '尚未集成'],
  'zh-HK': ['工作區', '稿件編輯', '校對', '出版排版', '尚未整合'],
  'zh-TW': ['工作區', '稿件編輯', '校對', '出版排版', '尚未整合'],
  zu: ['Indawo yokusebenza', 'Ukuhlela umbhalo wesandla', 'Ukuhlola amaphutha', 'Ukuhlelwa kokushicilelwa', 'Akukahlanganiswa'],
} as const satisfies Record<StudioUiLocale, WorkspaceLabels>;

export function getWorkspaceSwitcherCopy(locale: string): { switcher: string; modes: Record<WorkspaceId, string>; pending: string } {
  const [switcher, manuscript, proofreading, publication, pending] = labels[resolveStudioUiLocale(locale) ?? 'en'];
  return { switcher, modes: { manuscript, proofreading, publication }, pending };
}

export function workspaceUnavailableLabel(locale: string): string {
  return locale === 'hu' ? 'Ebben a munkamenetben nem elérhető' : locale === 'de' ? 'In dieser Sitzung nicht verfügbar' : 'Not available in this session';
}
