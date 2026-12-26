import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';
import enUS from '@rotas/core/locales/en-US.json';
import ptBR from '@rotas/core/locales/pt-BR.json';
import esES from '@rotas/core/locales/es-ES.json';

const resources = {
  'en-US': { translation: enUS },
  'pt-BR': { translation: ptBR },
  'es-ES': { translation: esES },
};

function resolveInitialLanguage(): string {
  const tag = Localization.getLocales()?.[0]?.languageTag || 'en-US';
  if (tag.startsWith('pt')) return 'pt-BR';
  if (tag.startsWith('es')) return 'es-ES';
  return 'en-US';
}

i18n.use(initReactI18next).init({
  resources,
  lng: resolveInitialLanguage(),
  fallbackLng: 'en-US',
  interpolation: { escapeValue: false },
});

export default i18n;
