import { resolveStudioUiLocale, type StudioUiLocale } from './platformLocales';

const labels: Record<StudioUiLocale, readonly [string, string]> = {
  af: ['{format} van die hele uitgawe', 'Kies die uitgawe en alle gekoppelde artikel-{format}’s'],
  am: ['የሙሉ እትሙ {format}', 'የእትሙንና የተያያዙትን ጽሑፎች {format} ይምረጡ'],
  bg: ['{format} на целия брой', 'Избор на {format} файловете на броя и всички свързани статии'],
  ca: ['{format} del número complet', 'Selecciona els {format} del número i de tots els articles vinculats'],
  cs: ['{format} celého čísla', 'Vybrat {format} čísla a všech propojených článků'],
  da: ['{format} af hele nummeret', 'Vælg {format}-filer for nummeret og alle tilknyttede artikler'],
  de: ['{format} der Gesamtausgabe', '{format}s der Ausgabe und aller verknüpften Beiträge auswählen'],
  el: ['{format} ολόκληρου του τεύχους', 'Επιλογή {format} τεύχους και όλων των συνδεδεμένων άρθρων'],
  en: ['Full issue {format}', 'Select {format}s for the issue and all linked articles'],
  es: ['{format} del número completo', 'Seleccionar los {format} del número y de todos los artículos vinculados'],
  et: ['Kogu numbri {format}', 'Vali numbri ja kõigi seotud artiklite {format}-id'],
  fi: ['Koko numeron {format}', 'Valitse numeron ja kaikkien siihen liitettyjen artikkelien {format}-tiedostot'],
  fil: ['{format} ng buong isyu', 'Piliin ang mga {format} ng isyu at lahat ng naka-link na artikulo'],
  fr: ['{format} du numéro complet', 'Sélectionner les {format} du numéro et de tous les articles associés'],
  ga: ['{format} na heagráin iomláine', 'Roghnaigh {format}anna na heagráin agus na n-alt nasctha go léir'],
  he: ['{format} של הגיליון המלא', 'בחירת קובצי {format} של הגיליון ושל כל המאמרים המקושרים'],
  hi: ['पूरे अंक की {format}', 'अंक और सभी संबद्ध लेखों की {format} चुनें'],
  hr: ['{format} cijelog broja', 'Odaberi {format}-ove broja i svih povezanih članaka'],
  hu: ['Teljes lapszám {format}-je', 'A lapszám és minden kapcsolt cikk {format}-jének kijelölése'],
  id: ['{format} edisi lengkap', 'Pilih {format} edisi dan semua artikel terkait'],
  is: ['{format} af öllu tölublaðinu', 'Velja {format}-skjöl tölublaðsins og allra tengdra greina'],
  it: ['{format} del fascicolo completo', 'Seleziona i {format} del fascicolo e di tutti gli articoli collegati'],
  ja: ['号全体の{format}', '号全体とリンクされたすべての論文の{format}を選択'],
  ko: ['전체 호 {format}', '해당 호와 연결된 모든 논문의 {format} 선택'],
  lt: ['Viso numerio {format}', 'Pasirinkti numerio ir visų susietų straipsnių {format}'],
  lv: ['Visa numura {format}', 'Atlasīt numura un visu saistīto rakstu {format}'],
  ms: ['{format} keluaran penuh', 'Pilih {format} keluaran dan semua artikel yang dipautkan'],
  mt: ['{format} tal-ħarġa sħiħa', 'Agħżel il-{format}s tal-ħarġa u tal-artikli marbuta kollha'],
  nl: ['{format} van het volledige nummer', '{format}’s van het nummer en alle gekoppelde artikelen selecteren'],
  no: ['{format} av hele utgaven', 'Velg {format}-filer for utgaven og alle tilknyttede artikler'],
  pl: ['{format} całego numeru', 'Wybierz pliki {format} numeru i wszystkich powiązanych artykułów'],
  pt: ['{format} da edição completa', 'Selecionar os {format}s da edição e de todos os artigos vinculados'],
  ro: ['{format} al numărului complet', 'Selectează {format}-urile numărului și ale tuturor articolelor asociate'],
  ru: ['{format} всего выпуска', 'Выбрать {format} выпуска и всех связанных статей'],
  sk: ['{format} celého čísla', 'Vybrať {format} čísla a všetkých prepojených článkov'],
  sl: ['{format} celotne številke', 'Izberi datoteke {format} številke in vseh povezanih člankov'],
  sr: ['{format} целог броја', 'Изабери {format} датотеке броја и свих повезаних чланака'],
  sv: ['{format} för hela numret', 'Välj {format}-filer för numret och alla länkade artiklar'],
  sw: ['{format} ya toleo zima', 'Chagua {format} za toleo na makala zote zilizounganishwa'],
  th: ['{format} ของทั้งฉบับ', 'เลือก {format} ของฉบับและบทความที่เชื่อมโยงทั้งหมด'],
  tr: ['Sayının tamamının {format} dosyası', 'Sayının ve tüm bağlantılı makalelerin {format} dosyalarını seç'],
  uk: ['{format} усього випуску', 'Вибрати {format} випуску та всіх пов’язаних статей'],
  vi: ['{format} của toàn bộ số báo', 'Chọn {format} của số báo và tất cả bài viết liên kết'],
  'zh-CN': ['整期 {format}', '选择整期及所有关联文章的 {format}'],
  'zh-HK': ['整期 {format}', '選取整期及所有相關文章的 {format}'],
  'zh-TW': ['整期 {format}', '選取整期及所有關聯文章的 {format}'],
  zu: ['I-{format} yalo lonke uhlelo', 'Khetha ama-{format} ohlelo nazo zonke izihloko ezixhunyiwe'],
};
export function issueFileLabels(locale: string, format: 'PDF' | 'HTML') {
  const language = resolveStudioUiLocale(locale) ?? 'en';
  if (format === 'HTML' && language === 'hu') return ['Teljes lapszám HTML-változata', 'A lapszám és minden kapcsolt cikk HTML-változatának kijelölése'] as const;
  if (format === 'HTML' && language === 'en') return ['Full issue HTML', 'Select HTML for the issue and all linked articles'] as const;
  const [issue, selectAll] = labels[language];
  return [issue.replace('{format}', format), selectAll.replace('{format}', format)] as const;
}
