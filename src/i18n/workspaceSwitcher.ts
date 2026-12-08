import { resolveStudioUiLocale, type StudioUiLocale } from './platformLocales';
import type { WorkspaceId } from '../workspace/registry';

type WorkspaceLabels = readonly [switcher: string, manuscript: string, proofreading: string, publication: string, pending: string, printPreview: string];
// Supplemental UI labels follow the same locale registry as the application.
// Stable workspace IDs are never translated.
const labels = {
  af: ['Werkruimte', 'Manuskripredigering', 'Proeflees', 'Publikasieredigering', 'Nog nie geïntegreer nie', 'Drukvoorskou'],
  am: ['የሥራ ቦታ', 'የጽሑፍ አርትዖት', 'እርማት', 'የሕትመት አርትዖት', 'ገና አልተዋሃደም', 'የህትመት ቅድመ እይታ'],
  bg: ['Работно пространство', 'Редактиране на ръкопис', 'Корекция', 'Оформление на публикация', 'Все още не е интегрирано', 'Предварителен преглед за печат'],
  ca: ['Espai de treball', 'Edició del manuscrit', 'Correcció de proves', 'Maquetació de publicacions', 'Encara no integrat', 'Previsualització d’impressió'],
  cs: ['Pracovní prostor', 'Úpravy rukopisu', 'Korektura', 'Sazba publikace', 'Dosud neintegrováno', 'Náhled tisku'],
  da: ['Arbejdsområde', 'Manuskriptredigering', 'Korrektur', 'Publikationslayout', 'Endnu ikke integreret', 'Vis udskrift'],
  de: ['Arbeitsbereich', 'Manuskriptbearbeitung', 'Korrektur', 'Publikationslayout', 'Noch nicht integriert', 'Druckvorschau'],
  el: ['Χώρος εργασίας', 'Επεξεργασία χειρογράφου', 'Διόρθωση', 'Σελιδοποίηση έκδοσης', 'Δεν έχει ακόμη ενσωματωθεί', 'Προεπισκόπηση εκτύπωσης'],
  en: ['Workspace', 'Manuscript editing', 'Proofreading', 'Publication layout', 'Not yet integrated', 'Print preview'],
  es: ['Espacio de trabajo', 'Edición del manuscrito', 'Corrección de pruebas', 'Maquetación de publicaciones', 'Aún no integrado', 'Vista previa de impresión'],
  et: ['Tööala', 'Käsikirja toimetamine', 'Korrektuur', 'Väljaande küljendamine', 'Pole veel integreeritud', 'Prindi eelvaade'],
  fi: ['Työtila', 'Käsikirjoituksen muokkaus', 'Oikoluku', 'Julkaisun taitto', 'Ei vielä integroitu', 'Tulostuksen esikatselu'],
  fil: ['Espasyo ng trabaho', 'Pag-edit ng manuskrito', 'Pagwawasto', 'Layout ng publikasyon', 'Hindi pa naisama', 'Preview ng pag-print'],
  fr: ['Espace de travail', 'Édition du manuscrit', 'Correction des épreuves', 'Mise en page de publication', 'Pas encore intégré', 'Aperçu avant impression'],
  ga: ['Spás oibre', 'Eagarthóireacht lámhscríbhinne', 'Profléamh', 'Leagan amach foilseacháin', 'Gan chomhtháthú fós', 'Réamhamharc priontála'],
  he: ['סביבת עבודה', 'עריכת כתב יד', 'הגהה', 'עימוד פרסום', 'טרם שולב', 'תצוגה מקדימה להדפסה'],
  hi: ['कार्यस्थान', 'पांडुलिपि संपादन', 'प्रूफरीडिंग', 'प्रकाशन लेआउट', 'अभी एकीकृत नहीं', 'प्रिंट पूर्वावलोकन'],
  hr: ['Radni prostor', 'Uređivanje rukopisa', 'Korektura', 'Prijelom publikacije', 'Još nije integrirano', 'Pretpregled ispisa'],
  hu: ['Munkaterület', 'Kéziratszerkesztés', 'Korrektúra', 'Kiadványszerkesztés', 'Még nincs integrálva', 'Nyomtatási előnézet'],
  id: ['Ruang kerja', 'Penyuntingan naskah', 'Koreksi naskah', 'Tata letak publikasi', 'Belum terintegrasi', 'Pratinjau cetak'],
  is: ['Vinnusvæði', 'Handritsritstjórn', 'Prófarkalestur', 'Umbrot útgáfu', 'Ekki enn samþætt', 'Forskoðun prentunar'],
  it: ['Area di lavoro', 'Modifica del manoscritto', 'Correzione di bozze', 'Impaginazione della pubblicazione', 'Non ancora integrato', 'Anteprima di stampa'],
  ja: ['ワークスペース', '原稿編集', '校正', '出版レイアウト', '未統合', '印刷プレビュー'],
  ko: ['작업 공간', '원고 편집', '교정', '출판 레이아웃', '아직 통합되지 않음', '인쇄 미리 보기'],
  lt: ['Darbo sritis', 'Rankraščio redagavimas', 'Korektūra', 'Leidinio maketavimas', 'Dar neintegruota', 'Spaudinio peržiūra'],
  lv: ['Darbvieta', 'Manuskripta rediģēšana', 'Korektūra', 'Izdevuma maketēšana', 'Vēl nav integrēts', 'Drukas priekšskatījums'],
  ms: ['Ruang kerja', 'Penyuntingan manuskrip', 'Pruf baca', 'Susun atur penerbitan', 'Belum disepadukan', 'Pratonton cetakan'],
  mt: ['Spazju tax-xogħol', 'Editjar tal-manuskritt', 'Qari tal-provi', 'Tqassim tal-pubblikazzjoni', 'Għadu mhux integrat', 'Previżjoni tal-istampar'],
  nl: ['Werkruimte', 'Manuscriptbewerking', 'Proeflezen', 'Publicatieopmaak', 'Nog niet geïntegreerd', 'Afdrukvoorbeeld'],
  no: ['Arbeidsområde', 'Manuskriptredigering', 'Korrektur', 'Publikasjonslayout', 'Ennå ikke integrert', 'Forhåndsvisning av utskrift'],
  pl: ['Obszar roboczy', 'Edycja rękopisu', 'Korekta', 'Skład publikacji', 'Jeszcze niezintegrowane', 'Podgląd wydruku'],
  pt: ['Área de trabalho', 'Edição do manuscrito', 'Revisão de provas', 'Paginação da publicação', 'Ainda não integrado', 'Pré-visualização de impressão'],
  ro: ['Spațiu de lucru', 'Editarea manuscrisului', 'Corectură', 'Tehnoredactarea publicației', 'Încă neintegrat', 'Previzualizare imprimare'],
  ru: ['Рабочая область', 'Редактирование рукописи', 'Корректура', 'Вёрстка публикации', 'Пока не интегрировано', 'Предварительный просмотр печати'],
  sk: ['Pracovný priestor', 'Úprava rukopisu', 'Korektúra', 'Sadzba publikácie', 'Zatiaľ neintegrované', 'Ukážka pred tlačou'],
  sl: ['Delovni prostor', 'Urejanje rokopisa', 'Korektura', 'Prelom publikacije', 'Še ni integrirano', 'Predogled tiskanja'],
  sr: ['Радни простор', 'Уређивање рукописа', 'Коректура', 'Прелом публикације', 'Још није интегрисано', 'Преглед штампе'],
  sv: ['Arbetsyta', 'Manuskriptredigering', 'Korrekturläsning', 'Publikationslayout', 'Ännu inte integrerat', 'Förhandsgranska utskrift'],
  sw: ['Eneo la kazi', 'Uhariri wa muswada', 'Usahihishaji', 'Mpangilio wa chapisho', 'Bado haijaunganishwa', 'Hakiki kabla ya kuchapisha'],
  th: ['พื้นที่ทำงาน', 'แก้ไขต้นฉบับ', 'พิสูจน์อักษร', 'จัดหน้าสิ่งพิมพ์', 'ยังไม่รวมเข้าด้วยกัน', 'ตัวอย่างก่อนพิมพ์'],
  tr: ['Çalışma alanı', 'Makale düzenleme', 'Düzeltme okuması', 'Yayın mizanpajı', 'Henüz entegre edilmedi', 'Baskı önizleme'],
  uk: ['Робоча область', 'Редагування рукопису', 'Коректура', 'Верстка публікації', 'Ще не інтегровано', 'Попередній перегляд друку'],
  vi: ['Không gian làm việc', 'Biên tập bản thảo', 'Hiệu đính', 'Dàn trang xuất bản', 'Chưa tích hợp', 'Xem trước khi in'],
  'zh-CN': ['工作区', '稿件编辑', '校对', '出版排版', '尚未集成', '打印预览'],
  'zh-HK': ['工作區', '稿件編輯', '校對', '出版排版', '尚未整合', '列印預覽'],
  'zh-TW': ['工作區', '稿件編輯', '校對', '出版排版', '尚未整合', '列印預覽'],
  zu: ['Indawo yokusebenza', 'Ukuhlela umbhalo wesandla', 'Ukuhlola amaphutha', 'Ukuhlelwa kokushicilelwa', 'Akukahlanganiswa', 'Ukubuka kuqala kokuphrinta'],
} as const satisfies Record<StudioUiLocale, WorkspaceLabels>;

export function getWorkspaceSwitcherCopy(locale: string): { switcher: string; modes: Record<WorkspaceId, string>; pending: string; printPreview: string } {
  const [switcher, manuscript, proofreading, publication, pending, printPreview] = labels[resolveStudioUiLocale(locale) ?? 'en'];
  return { switcher, modes: { manuscript, proofreading, publication }, pending, printPreview };
}

export function workspaceUnavailableLabel(locale: string): string {
  return locale === 'hu' ? 'Ebben a munkamenetben nem elérhető' : locale === 'de' ? 'In dieser Sitzung nicht verfügbar' : 'Not available in this session';
}
