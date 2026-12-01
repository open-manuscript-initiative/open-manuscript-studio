import type { ExchangeFormat } from './exchange';

export const STUDIO_ADAPTER_REGISTRY_VERSION = '0.1.0' as const;
export type OfficeImportFormat = 'docx' | 'odt';
export type DirectExportFormat = 'omi-json' | 'docx' | 'odt' | 'idml' | 'xtg' | 'mif' | 'sla' | 'latex' | 'epub';
export type HostExportFormat = Exclude<ExchangeFormat, DirectExportFormat>;
export interface StudioExchangeAdapter {
  id: string;
  registryVersion: typeof STUDIO_ADAPTER_REGISTRY_VERSION;
  direction: 'import' | 'export';
  format: ExchangeFormat;
  invocation: 'office-import' | 'direct-export' | 'host-composed-export';
  projection: 'semantic' | 'publication';
  mobile: boolean;
  formatEdition: 'unverified';
  evidence: 'partial';
}
type ExportEntry = Pick<StudioExchangeAdapter, 'invocation' | 'projection' | 'mobile'>;
const direct = (projection: ExportEntry['projection'], mobile = true): ExportEntry =>
  ({ invocation: 'direct-export', projection, mobile });
const composed = (projection: ExportEntry['projection']): ExportEntry =>
  ({ invocation: 'host-composed-export', projection, mobile: true });
const exportEntries: Readonly<Record<ExchangeFormat, ExportEntry>> = Object.freeze({
  omi: composed('semantic'),
  'omi-json': direct('semantic'),
  docx: direct('semantic'),
  odt: direct('semantic'),
  jats: composed('semantic'),
  html: composed('publication'),
  idml: direct('publication', false),
  xtg: direct('publication', false),
  mif: direct('publication', false),
  sla: direct('publication', false),
  latex: direct('publication'),
  epub: direct('publication'),
  pdf: composed('publication'),
});
const make = (direction: StudioExchangeAdapter['direction'], format: ExchangeFormat, entry: ExportEntry): StudioExchangeAdapter =>
  Object.freeze({ id: 'urn:omi:studio:adapter:'+direction+':'+format,
    registryVersion: STUDIO_ADAPTER_REGISTRY_VERSION, direction, format, ...entry,
    formatEdition: 'unverified', evidence: 'partial' });

const adapters: readonly StudioExchangeAdapter[] = Object.freeze([
  ...(['docx', 'odt'] as const).map(format => make('import', format, {
    invocation: 'office-import', projection: 'semantic', mobile: true,
  })),
  ...Object.entries(exportEntries).map(([format, entry]) => make('export', format as ExchangeFormat, entry)),
]);
export function listStudioExchangeAdapters(): readonly StudioExchangeAdapter[] {
  return adapters;
}
export function resolveStudioExchangeAdapter(direction: 'import' | 'export', format: string): StudioExchangeAdapter {
  const entry = adapters.find(a => a.direction === direction && a.format === format);
  if (!entry) throw new Error('MAPPING_UNAVAILABLE');
  return entry;
}
export function isDirectExportFormat(format: ExchangeFormat): format is DirectExportFormat {
  return resolveStudioExchangeAdapter('export', format).invocation === 'direct-export';
}
export function isStudioExportAvailable(format: ExchangeFormat, mobile: boolean): boolean {
  const adapter = resolveStudioExchangeAdapter('export', format);
  return !mobile || adapter.mobile;
}
