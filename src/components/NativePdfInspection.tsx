import { useLayoutEffect, useRef, useState } from 'react';
import { subscribeNativeServerSelection } from '../platform/nativeServerSelection';
import { useAuthStore } from '../store/authStore';
import {
  defaultPersonalPdfSettings, inspectNativePersonalPdf, PersonalPdfLimitError, type PersonalPdfOffer, type PersonalPdfSettings,
} from '../services/personalPdf';
import { PdfEnvironmentError, RemotePdfError } from '../services/remotePdfJob';
import { personalPdfCopy, PersonalPdfFields, PersonalPdfQuote } from './PersonalPdfSettings';
import { environmentCopy } from './PdfEnvironmentReport';

const labels = {
  hu: {
    title: 'Személyes PDF-szolgáltató ellenőrzése',
    hint: 'Az alkalmazás ellenőrzi a jogosultságodat, majd közvetlenül lekéri a szolgáltató feltételeit. A kézirat a készüléken marad. Külső exportot a webes Studióban indíthatsz.',
    failed: 'Ellenőrizd a személyes hozzáférést, a HTTPS-címet és a szolgáltató natív hozzáférési beállítását.',
    cancel: 'Megszakítás',
  },
  en: {
    title: 'Check personal PDF provider',
    hint: 'The app checks your access and requests terms directly from the provider. Your manuscript stays on this device. Use web Studio for external export.',
    failed: 'Check personal access, the HTTPS address and the provider’s native access setting.',
    cancel: 'Cancel',
  },
  de: {
    title: 'Persönlichen PDF-Anbieter prüfen',
    hint: 'Die App prüft deinen Zugang und ruft die Bedingungen direkt beim Anbieter ab. Dein Manuskript bleibt auf dem Gerät. Externe Exporte startest du in der Webversion.',
    failed: 'Prüfe deinen Zugang, die HTTPS-Adresse und die Freigabe der App beim Anbieter.',
    cancel: 'Abbrechen',
  },
};

export function NativePdfInspection({ locale, disabled }: { locale: string; disabled: boolean }) {
  const copy = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  const [open, setOpen] = useState(false);
  return <details className="external-pdf-probe" data-testid="native-pdf-inspection" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{copy.title}</summary>
    {open && <Inspection locale={locale} disabled={disabled} copy={copy} />}
  </details>;
}

function Inspection({ locale, disabled, copy }: { locale: string; disabled: boolean; copy: typeof labels.en }) {
  const terms = personalPdfCopy(locale);
  const inventory = environmentCopy(locale);
  const [settings, setSettings] = useState<PersonalPdfSettings>(defaultPersonalPdfSettings);
  const [result, setResult] = useState<PersonalPdfOffer | string>();
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  function reset() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setResult(undefined);
  }
  useLayoutEffect(() => {
    const clear = () => { reset(); setSettings(defaultPersonalPdfSettings); };
    const stop = subscribeNativeServerSelection(clear);
    const off = useAuthStore.subscribe((next, prev) => {
      if (next.session?.userId !== prev.session?.userId || next.session?.createdAt !== prev.session?.createdAt) clear();
    });
    window.addEventListener('pagehide', clear);
    return () => {
      stop(); off(); window.removeEventListener('pagehide', clear);
      active.current?.abort(); active.current = null;
    };
  }, []);

  async function inspect() {
    if (active.current || disabled) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setResult(undefined);
    try {
      const offer = await inspectNativePersonalPdf(settings, request.signal);
      if (active.current === request) setResult(offer);
    } catch (error) {
      if (active.current === request) setResult(error instanceof PersonalPdfLimitError ? terms.refused :
        error instanceof PdfEnvironmentError ? inventory.error :
        error instanceof RemotePdfError && error.reason === 'origin' ? terms.invalidOrigin :
        error instanceof RemotePdfError && error.reason === 'capability' ? terms.incompatible : copy.failed);
    } finally {
      if (active.current === request) { active.current = null; setBusy(false); }
    }
  }

  return <div className="external-pdf-probe__body">
    <p>{copy.hint}</p>
    <PersonalPdfFields settings={settings} copy={terms} disabled={busy || disabled}
      onChange={next => { reset(); setSettings(next); }} />
    {busy ? <button type="button" onClick={reset}>{copy.cancel}</button> :
      <button type="button" disabled={disabled} onClick={() => void inspect()}>{terms.inspect}</button>}
    {typeof result === 'string' ? <p role="alert">{result}</p> : result && <section className="pdf-environment-report">
      <strong role="status">{result.origin} · {result.capabilities.region}</strong>
      <p><PersonalPdfQuote terms={result.capabilities} locale={locale} copy={terms} /></p>
      <p>{result.capabilities.renderer} {result.capabilities.rendererVersion}</p>
      {result.environment ? <details>
        <summary>{inventory.details}</summary>
        {result.environment.manifest.fonts.map(font => <p key={font.family}><bdi>{font.family}</bdi> · {font.versions.map(v => v || '?').join(', ')}</p>)}
        {result.environment.manifest.iccProfiles.map(profile => <p key={profile.condition}>
          ICC · {profile.condition.toUpperCase()} · {profile.version} · <code>{profile.sha256}</code></p>)}
        <p>SHA-256 · <code>{result.environment.digest}</code></p>
        <p>{inventory.caution}</p>
      </details> : <p>{inventory.unknown}</p>}
    </section>}
  </div>;
}
