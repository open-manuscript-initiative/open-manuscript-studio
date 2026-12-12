import { setupLabels } from '../i18n/uiSetupCopy';
import { Languages } from 'lucide-react';

import {
  localeLabels,
  supportedLocales,
  type SupportedLocale,
  useTranslation,
} from '../i18n';

interface LanguageSwitcherProps {
  showAllLocales?: boolean;
}

export function LanguageSwitcher({
  showAllLocales = false,
}: LanguageSwitcherProps) {
  const {
    locale,
    enabledLocales,
    manageUiLanguages,
    setLocale,
    t,
  } = useTranslation();

  const locales = showAllLocales && !manageUiLanguages
    ? supportedLocales
    : enabledLocales;

  return (
    <label
      className="focus-language-switcher"
      title={t('studio.languageSwitcher')}
    >
      <Languages size={16} aria-hidden="true" />
      <span className="sr-only">
        {t('studio.languageSwitcher')}
      </span>
      <select
        value={locale}
        aria-label={t('studio.languageSwitcher')}
        onChange={event => {
          if (event.target.value === 'manage') manageUiLanguages?.();
          else setLocale(event.target.value as SupportedLocale);
        }}
      >
        {locales.map((availableLocale) => (
          <option
            key={availableLocale}
            value={availableLocale}
          >
            {localeLabels[availableLocale]}
          </option>
        ))}
        {manageUiLanguages && <option value="manage">{setupLabels[locale][0]}…</option>}
      </select>
    </label>
  );
}
