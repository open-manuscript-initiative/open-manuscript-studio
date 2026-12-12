import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  isTranslationDictionaryLoaded,
  loadTranslationDictionary,
  supportedLocales,
} from './config';
import {
  loadEnabledUiLocales,
  resolveInitialUiLocale,
  saveEnabledUiLocales,
  saveUiLocale,
} from './storage';
import { UiLanguageSetup } from '../components/UiLanguageSetup';
import { installedUi } from './nativeUiPacks';
import { getStudioLocaleDirection } from './platformLocales';
import { translate, translateCatalog, type AppTranslationKey } from './translate';
import type { SupportedLocale } from './types';

export interface I18nContextValue {
  locale: SupportedLocale;
  enabledLocales: readonly SupportedLocale[];
  manageUiLanguages?: () => void;
  setLocale: (locale: SupportedLocale) => void;
  setLocaleEnabled: (
    locale: SupportedLocale,
    enabled: boolean,
  ) => void;
  t: (key: AppTranslationKey) => string;
}

export const I18nContext =
  createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: PropsWithChildren) {
  const [enabledLocales, setEnabledLocales] = useState<
    SupportedLocale[]
  >(() => loadEnabledUiLocales());
  const [locale, setLocaleState] = useState<SupportedLocale>(
    () => resolveInitialUiLocale(),
  );
  const [translationRevision, setTranslationRevision] = useState(0);
  const localeRequestId = useRef(0);
  const [managing, setManaging] = useState(false);
  const installed = installedUi();

  const setLocale = useCallback((nextLocale: SupportedLocale) => {
    const profile = installedUi();
    if (profile && !profile.locales.includes(nextLocale)) return;
    const requestId = ++localeRequestId.current;

    void loadTranslationDictionary(nextLocale)
      .then(() => {
        if (requestId !== localeRequestId.current) {
          return;
        }

        setEnabledLocales((currentEnabledLocales) => {
          if (currentEnabledLocales.includes(nextLocale)) {
            return currentEnabledLocales;
          }

          const nextEnabledLocales = supportedLocales.filter(
            (candidate) =>
              currentEnabledLocales.includes(candidate) ||
              candidate === nextLocale,
          );
          saveEnabledUiLocales(nextEnabledLocales);
          return [...nextEnabledLocales];
        });

        setLocaleState(nextLocale);
        saveUiLocale(nextLocale);
      })
      .catch((error) => {
        console.warn(
          `Studio locale ${nextLocale} could not be loaded.`,
          error,
        );
      });
  }, []);

  const setLocaleEnabled = useCallback(
    (targetLocale: SupportedLocale, enabled: boolean) => {
      if (installedUi()) return;
      setEnabledLocales((currentEnabledLocales) => {
        if (!enabled && targetLocale === locale) {
          return currentEnabledLocales;
        }

        const nextLocaleSet = new Set(currentEnabledLocales);

        if (enabled) {
          nextLocaleSet.add(targetLocale);
        } else if (nextLocaleSet.size > 1) {
          nextLocaleSet.delete(targetLocale);
        }

        const nextEnabledLocales = supportedLocales.filter(
          (candidate) => nextLocaleSet.has(candidate),
        );

        saveEnabledUiLocales(nextEnabledLocales);
        return [...nextEnabledLocales];
      });
    },
    [locale],
  );

  useEffect(() => {
    document.title = translateCatalog(locale, '/interface/pageTitle');
    document.documentElement.lang = locale;
    document.documentElement.dir = getStudioLocaleDirection(locale);
  }, [locale, translationRevision]);

  useEffect(() => {
    if (isTranslationDictionaryLoaded(locale)) {
      return;
    }

    let cancelled = false;
    void loadTranslationDictionary(locale)
      .then(() => {
        if (!cancelled) {
          setTranslationRevision((current) => current + 1);
        }
      })
      .catch((error) => {
        console.warn(
          `Studio locale ${locale} could not be loaded.`,
          error,
        );
      });

    return () => {
      cancelled = true;
    };
  }, [locale]);

  const t = useCallback(
    (key: AppTranslationKey) => translate(locale, key),
    [locale],
  );

  const value: I18nContextValue = {
    locale,
    enabledLocales,
    setLocale,
    setLocaleEnabled,
    manageUiLanguages: installed ? () => {
      localeRequestId.current++;
      setManaging(true);
    } : undefined,
    t,
  };

  return (
    <I18nContext.Provider value={value}>
      {children}
      {managing && installed && (
        <UiLanguageSetup
          initial={installed}
          onCancel={() => setManaging(false)}
          onAccept={next => {
            setEnabledLocales(next.locales);
            setLocaleState(next.active);
            setManaging(false);
          }}
        />
      )}
    </I18nContext.Provider>
  );
}
