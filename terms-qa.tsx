import React, { useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import AdminTermsEditScreen from './components/new/AdminTermsEditScreen';
import TermsMarkdown from './components/shared/TermsMarkdown';
import TermsModal from './components/shared/TermsModal';
import { ToastProvider } from './components/common/Toast';
import { DialogProvider } from './components/common/Dialog';
import { useTranslations } from './components/shared/LoginScreen';
import { createMemoryTermsStore } from './utils/terms/memoryStore';
import { TERMS_QA_PLAIN_LIVE, TERMS_QA_SPANISH_SAMPLE } from './utils/terms/qaSample';

type QaView = 'dashboard' | 'terms';

const QA_COPY = {
  es: {
    banner: 'QA local de términos — solo datos ficticios',
    hint: 'Esta página usa términos de ejemplo en memoria. No inicia sesión ni habla con Firestore.',
    openUser: 'Abrir la ventana de términos del usuario',
    plain: 'Mostrar texto plano de ejemplo en la ventana del usuario',
    plainHint: 'El editor arranca con un ejemplo largo en Markdown en español. Usa Leer para revisar el formato.',
    menu: 'Menú inferior de ejemplo',
    pasteLabel: 'Pega un texto largo para previsualizarlo',
    pastePreview: 'Previsualizar el texto pegado',
    pasteHeading: 'Vista previa del texto pegado',
  },
  en: {
    banner: 'Local terms QA — fake data only',
    hint: 'This page uses in-memory sample terms. It does not sign in or talk to Firestore.',
    openUser: 'Open the user terms window',
    plain: 'Show the plain-text sample in the user window',
    plainHint: 'The editor starts with a long Spanish Markdown sample. Use Read to check formatting.',
    menu: 'Sample bottom menu',
    pasteLabel: 'Paste long text to preview it',
    pastePreview: 'Preview the pasted text',
    pasteHeading: 'Preview of the pasted text',
  },
} as const;

const TermsQaApp: React.FC = () => {
  const { t, language, setLanguage } = useTranslations();
  const qa = QA_COPY[language];
  const store = useMemo(
    () => createMemoryTermsStore({ liveContent: TERMS_QA_SPANISH_SAMPLE, revision: 0 }),
    [],
  );
  const [view, setView] = useState<QaView>('dashboard');
  const [liveContent, setLiveContent] = useState(TERMS_QA_SPANISH_SAMPLE);
  const [showUserTerms, setShowUserTerms] = useState(false);
  const [editorSeed, setEditorSeed] = useState(0);
  const [pasted, setPasted] = useState('');
  const [pastePreview, setPastePreview] = useState('');

  const openTerms = () => setView('terms');

  return (
    <div className="min-h-screen bg-slate-100 text-black">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-purple-700">{qa.banner}</p>
          <h1 className="text-lg font-bold">{t('admin dashboard')}</h1>
        </div>
        <button
          type="button"
          className="min-h-11 px-3 rounded-lg border border-slate-300 text-sm font-semibold"
          onClick={() => setLanguage(language === 'es' ? 'en' : 'es')}
        >
          {language === 'es' ? 'EN' : 'ES'}
        </button>
      </header>

      <main className="p-4 pb-28">
        {view === 'dashboard' && (
          <div className="bg-white rounded-xl shadow p-4 space-y-4" data-qa="entry">
            <p className="text-sm text-slate-600">{qa.hint}</p>
            <nav className="flex flex-wrap gap-2" aria-label="Tabs">
              <span className="px-3 py-2 text-sm font-semibold rounded-lg bg-slate-50">{t('clients')}</span>
              <span className="px-3 py-2 text-sm font-semibold rounded-lg bg-slate-50">{t('settings')}</span>
              <button
                type="button"
                onClick={openTerms}
                className="px-3 py-2 text-sm font-semibold rounded-lg bg-purple-100 text-purple-700"
              >
                {t('terms and conditions')}
              </button>
            </nav>
            <button
              type="button"
              className="min-h-11 w-full rounded-lg border border-slate-300 font-semibold"
              onClick={() => setShowUserTerms(true)}
            >
              {qa.openUser}
            </button>
            <button
              type="button"
              className="min-h-11 w-full rounded-lg bg-slate-800 text-white font-semibold"
              onClick={() => {
                setLiveContent(TERMS_QA_PLAIN_LIVE);
                setEditorSeed((value) => value + 1);
              }}
            >
              {qa.plain}
            </button>
            <p className="text-xs text-slate-500">{qa.plainHint}</p>
            <label htmlFor="terms-qa-paste" className="block text-sm font-semibold">{qa.pasteLabel}</label>
            <textarea
              id="terms-qa-paste"
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
              rows={8}
              className="w-full min-h-[20dvh] p-3 border border-slate-300 rounded-md text-base"
            />
            <button
              type="button"
              className="min-h-11 w-full rounded-lg bg-purple-600 text-white font-semibold"
              onClick={() => setPastePreview(pasted)}
            >
              {qa.pastePreview}
            </button>
            {pastePreview ? (
              <div className="border border-slate-200 rounded-lg p-3" data-qa="paste-preview">
                <p className="text-sm font-semibold mb-2">{qa.pasteHeading}</p>
                <TermsMarkdown content={pastePreview} />
              </div>
            ) : null}
          </div>
        )}

        {view === 'terms' && (
          <AdminTermsEditScreen
            key={editorSeed}
            liveContent={liveContent}
            loadState="ready"
            actor={{ uid: 'qa-admin', email: 'qa-admin@example.test' }}
            store={store}
            onBack={() => {
              setLiveContent(store.snapshot().liveContent || liveContent);
              setView('dashboard');
            }}
            t={t}
            actionBarOffset={76}
          />
        )}
      </main>

      <nav
        className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-slate-200 px-4 py-3 flex justify-around text-xs font-semibold"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
        aria-label={qa.menu}
      >
        <span>{t('clients')}</span>
        <span>{t('settings')}</span>
        <span>{t('terms and conditions')}</span>
      </nav>

      {showUserTerms && (
        <TermsModal content={liveContent} onClose={() => setShowUserTerms(false)} t={t} />
      )}
    </div>
  );
};

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing root');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ToastProvider>
      <DialogProvider>
        <TermsQaApp />
      </DialogProvider>
    </ToastProvider>
  </React.StrictMode>,
);
