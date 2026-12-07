import type { StudioUiLocale } from './platformLocales';

const labels: Record<StudioUiLocale, readonly [string, string, string]> = {
  af: ['Inhoud', 'Gedrukte bladsye', 'Laai die volledige uitgawe af'],
  am: ['ይዘት', 'የታተሙ ገጾች', 'ሙሉውን እትም ያውርዱ'],
  bg: ['Съдържание', 'Печатни страници', 'Изтегляне на целия брой'],
  ca: ['Índex', 'Pàgines impreses', 'Descarrega el número complet'],
  cs: ['Obsah', 'Tištěné stránky', 'Stáhnout celé číslo'],
  da: ['Indhold', 'Trykte sider', 'Download hele nummeret'],
  de: ['Inhalt', 'Druckseiten', 'Gesamte Ausgabe herunterladen'],
  el: ['Περιεχόμενα', 'Έντυπες σελίδες', 'Λήψη ολόκληρου του τεύχους'],
  en: ['Contents', 'Print pages', 'Download complete issue'],
  es: ['Contenido', 'Páginas impresas', 'Descargar el número completo'],
  et: ['Sisukord', 'Trükileheküljed', 'Laadi alla kogu number'],
  fi: ['Sisällys', 'Painetut sivut', 'Lataa koko numero'],
  fil: ['Mga nilalaman', 'Mga nakalimbag na pahina', 'I-download ang buong isyu'],
  fr: ['Sommaire', 'Pages imprimées', 'Télécharger le numéro complet'],
  ga: ['Clár na n-ábhar', 'Leathanaigh chlóite', 'Íoslódáil an t-eagrán iomlán'],
  he: ['תוכן העניינים', 'עמודים מודפסים', 'הורדת הגיליון המלא'],
  hi: ['विषय सूची', 'मुद्रित पृष्ठ', 'पूरा अंक डाउनलोड करें'],
  hr: ['Sadržaj', 'Tiskane stranice', 'Preuzmi cijeli broj'],
  hu: ['Tartalom', 'Nyomtatott oldalak', 'Teljes lapszám letöltése'],
  id: ['Daftar isi', 'Halaman cetak', 'Unduh edisi lengkap'],
  is: ['Efnisyfirlit', 'Prentaðar síður', 'Sækja allt tölublaðið'],
  it: ['Indice', 'Pagine stampate', 'Scarica il fascicolo completo'],
  ja: ['目次', '印刷版のページ', '号全体をダウンロード'],
  ko: ['목차', '인쇄본 페이지', '전체 호 다운로드'],
  lt: ['Turinys', 'Spausdinto leidinio puslapiai', 'Atsisiųsti visą numerį'],
  lv: ['Saturs', 'Drukātās lappuses', 'Lejupielādēt visu numuru'],
  ms: ['Kandungan', 'Halaman bercetak', 'Muat turun keluaran penuh'],
  mt: ['Werrej', 'Paġni stampati', 'Niżżel il-ħarġa sħiħa'],
  nl: ['Inhoud', 'Gedrukte pagina’s', 'Volledig nummer downloaden'],
  no: ['Innhold', 'Trykte sider', 'Last ned hele utgaven'],
  pl: ['Spis treści', 'Strony drukowane', 'Pobierz cały numer'],
  pt: ['Sumário', 'Páginas impressas', 'Baixar a edição completa'],
  ro: ['Cuprins', 'Pagini tipărite', 'Descarcă numărul complet'],
  ru: ['Содержание', 'Печатные страницы', 'Скачать весь выпуск'],
  sk: ['Obsah', 'Tlačené strany', 'Stiahnuť celé číslo'],
  sl: ['Kazalo', 'Tiskane strani', 'Prenesi celotno številko'],
  sr: ['Садржај', 'Штампане странице', 'Преузми цео број'],
  sv: ['Innehåll', 'Tryckta sidor', 'Ladda ned hela numret'],
  sw: ['Yaliyomo', 'Kurasa zilizochapishwa', 'Pakua toleo zima'],
  th: ['สารบัญ', 'หน้าในฉบับพิมพ์', 'ดาวน์โหลดทั้งฉบับ'],
  tr: ['İçindekiler', 'Basılı sayfalar', 'Sayının tamamını indir'],
  uk: ['Зміст', 'Друковані сторінки', 'Завантажити весь випуск'],
  vi: ['Mục lục', 'Trang in', 'Tải xuống toàn bộ số báo'],
  'zh-CN': ['目录', '印刷版页码', '下载整期'],
  'zh-HK': ['目錄', '印刷版頁碼', '下載整期'],
  'zh-TW': ['目錄', '印刷版頁碼', '下載整期'],
  zu: ['Okuqukethwe', 'Amakhasi aphrintiwe', 'Landa lonke uhlelo'],
};

export function journalEpubLabels(locale: string) {
  const tag = locale.replaceAll('_', '-').toLowerCase();
  const exact = Object.keys(labels).find(key => key.toLowerCase() === tag);
  const language = tag.split('-')[0];
  const key = exact ?? (language === 'zh' ? (/hant|tw|hk/.test(tag) ? 'zh-TW' : 'zh-CN') : language);
  const [contents, printPages, downloadIssue] = Object.hasOwn(labels, key) ? labels[key as StudioUiLocale] : labels.en;
  return { contents, printPages, downloadIssue };
}
