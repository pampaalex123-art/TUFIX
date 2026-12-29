import React, { useCallback, useEffect, useState } from 'react';
import TermsMarkdown from '../shared/TermsMarkdown';
import { useDialog } from '../common/Dialog';
import { useToast } from '../common/Toast';
import {
  TermsActor,
  TermsLoadState,
  TermsStaleError,
  TermsStore,
  TermsVersion,
} from '../../utils/terms/types';

type TermsPanel = 'read' | 'edit' | 'preview' | 'history' | 'version';

interface AdminTermsEditScreenProps {
  liveContent: string;
  loadState: TermsLoadState;
  actor: TermsActor | null;
  store: TermsStore;
  onBack: () => void;
  t: (key: string, replacements?: Record<string, string | number>) => string;
  actionBarOffset?: number;
}

function formatSavedAt(iso: string, languageHint: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(languageHint === 'es' ? 'es' : 'en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return iso;
  }
}

const AdminTermsEditScreen: React.FC<AdminTermsEditScreenProps> = ({
  liveContent,
  loadState,
  actor,
  store,
  onBack,
  t,
  actionBarOffset = 0,
}) => {
  const { showConfirm } = useDialog();
  const { showToast } = useToast();
  const [panel, setPanel] = useState<TermsPanel>('read');
  const [draft, setDraft] = useState(liveContent);
  const [savedLive, setSavedLive] = useState(liveContent);
  const [revision, setRevision] = useState(0);
  const [versions, setVersions] = useState<TermsVersion[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [storeReady, setStoreReady] = useState(false);
  const [storeError, setStoreError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<TermsVersion | null>(null);
  const [keyboardInset, setKeyboardInset] = useState(0);

  const canRead = loadState === 'ready';
  const canManage = canRead && storeReady && !storeError && !!actor?.uid;
  const dirty = draft !== savedLive;
  const languageHint = t('cancel') === 'Cancelar' ? 'es' : 'en';

  const refreshStore = useCallback(async () => {
    try {
      const live = await store.loadLive();
      setRevision(live.revision);
      if (live.liveContent) setSavedLive(live.liveContent);
      setStoreError(false);
      setStoreReady(true);
      try {
        const list = await store.listVersions();
        setVersions(list);
        setHistoryError(false);
      } catch {
        setHistoryError(true);
      }
    } catch {
      setStoreError(true);
      setStoreReady(true);
    }
  }, [store]);

  useEffect(() => {
    if (loadState !== 'ready') return;
    void refreshStore();
  }, [loadState, refreshStore]);

  useEffect(() => {
    if (loadState === 'ready' && !dirty) {
      setDraft(liveContent);
      setSavedLive(liveContent);
    }
  }, [liveContent, loadState, dirty]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardInset(inset);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);

  const confirmDiscard = async () => {
    if (!dirty) return true;
    return showConfirm(t('terms discard warning'), {
      title: t('terms discard title'),
      confirmLabel: t('terms discard confirm'),
      cancelLabel: t('terms keep editing'),
      isDestructive: true,
    });
  };

  const leaveEdit = async (next: TermsPanel) => {
    if (!(await confirmDiscard())) return;
    setDraft(savedLive);
    setPanel(next);
  };

  const handleBack = async () => {
    if (panel === 'edit' || panel === 'preview') {
      if (!(await confirmDiscard())) return;
    }
    onBack();
  };

  const persist = async (content: string, kind: 'save' | 'restore', restoredFromId?: string) => {
    if (!canManage || !actor?.uid) {
      showToast(t('terms load blocked'), 'error');
      return;
    }
    const confirmed = await showConfirm(t('terms save live warning'), {
      title: t('terms save live title'),
      confirmLabel: t('terms save live confirm'),
      cancelLabel: t('cancel'),
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const result = await store.save({
        content,
        expectedRevision: revision,
        actor,
        kind,
        restoredFromId,
        fallbackLiveContent: savedLive,
      });
      setSavedLive(result.content);
      setDraft(result.content);
      setRevision(result.revision);
      const list = await store.listVersions();
      setVersions(list);
      setPanel('read');
      showToast(t('terms and services updated successfully'), 'success');
    } catch (error) {
      if (error instanceof TermsStaleError) {
        showToast(t('terms stale save'), 'error');
        await refreshStore();
      } else {
        console.error('Failed to save terms:', error);
        showToast(t('terms save failed'), 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const restoreVersion = async (version: TermsVersion) => {
    const confirmed = await showConfirm(t('terms restore warning'), {
      title: t('terms restore title'),
      confirmLabel: t('terms restore confirm'),
      cancelLabel: t('cancel'),
    });
    if (!confirmed) return;
    await persist(version.content, 'restore', version.id);
  };

  const blockedMessage = loadState === 'loading'
    ? t('terms loading')
    : loadState === 'error'
      ? t('terms load failed')
      : null;

  const actionBarStyle: React.CSSProperties = {
    bottom: keyboardInset,
    paddingBottom: `calc(${actionBarOffset}px + max(0.75rem, env(safe-area-inset-bottom, 0px)))`,
  };

  return (
    <div className={`container mx-auto max-w-4xl ${canManage && (panel === 'edit' || panel === 'preview' || panel === 'version') ? 'pb-56' : 'pb-24'}`}>
      <button
        type="button"
        onClick={() => void handleBack()}
        className="flex items-center text-black font-semibold mb-4 min-h-11"
      >
        &larr; {t('back to dashboard')}
      </button>

      <div className="bg-white rounded-xl shadow-lg p-4 sm:p-8 space-y-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-black">{t('terms and conditions')}</h1>
          <p className="text-slate-600 mt-2 text-sm sm:text-base">{t('terms admin subtitle')}</p>
        </div>

        {blockedMessage && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-black" role="status">
            {blockedMessage}
          </div>
        )}

        {canRead && !canManage && storeReady && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-black" role="status">
            {t('terms store unavailable')}
          </div>
        )}

        {canRead && panel === 'read' && !canManage && (
          <div className="border-t border-slate-200 pt-4" data-terms-panel="read">
            <TermsMarkdown content={savedLive} />
          </div>
        )}

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => (panel === 'edit' || panel === 'preview' ? void leaveEdit('read') : setPanel('read'))}
              className={`min-h-11 px-3 py-2 rounded-lg text-sm font-semibold ${panel === 'read' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-black'}`}
            >
              {t('terms read tab')}
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(savedLive);
                setPanel('edit');
              }}
              className={`min-h-11 px-3 py-2 rounded-lg text-sm font-semibold ${panel === 'edit' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-black'}`}
            >
              {t('terms edit tab')}
            </button>
            <button
              type="button"
              onClick={() => (panel === 'edit' || panel === 'preview' ? void leaveEdit('history') : setPanel('history'))}
              className={`min-h-11 px-3 py-2 rounded-lg text-sm font-semibold ${panel === 'history' || panel === 'version' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-black'}`}
            >
              {t('terms history tab')}
            </button>
          </div>
        )}

        {canManage && panel === 'read' && (
          <div className="border-t border-slate-200 pt-4" data-terms-panel="read">
            <TermsMarkdown content={savedLive} />
          </div>
        )}

        {canManage && panel === 'edit' && (
          <div className="border-t border-slate-200 pt-4 space-y-3" data-terms-panel="edit">
            <label htmlFor="terms-editor" className="block text-sm font-semibold text-black">
              {t('terms editor label')}
            </label>
            <textarea
              id="terms-editor"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={16}
              className="w-full min-h-[50dvh] p-3 border border-slate-300 rounded-md shadow-sm focus:ring-purple-500 focus:border-purple-500 text-base bg-white text-black"
            />
            <p className="text-xs text-slate-600">{t('terms markdown hint')}</p>
          </div>
        )}

        {canManage && panel === 'preview' && (
          <div className="border-t border-slate-200 pt-4" data-terms-panel="preview">
            <p className="text-sm font-semibold text-black mb-3">{t('terms preview heading')}</p>
            <TermsMarkdown content={draft} />
          </div>
        )}

        {canManage && panel === 'history' && (
          <div className="border-t border-slate-200 pt-4 space-y-3" data-terms-panel="history">
            {historyError && <p className="text-sm text-red-700">{t('terms history failed')}</p>}
            {!historyError && versions.length === 0 && (
              <p className="text-sm text-slate-600">{t('terms history empty')}</p>
            )}
            <ul className="space-y-2">
              {versions.map((version) => (
                <li key={version.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedVersion(version);
                      setPanel('version');
                    }}
                    className="w-full text-left rounded-lg border border-slate-200 p-3 hover:bg-slate-50 min-h-11"
                  >
                    <p className="font-semibold text-black">
                      {version.kind === 'baseline'
                        ? t('terms version baseline')
                        : version.kind === 'restore'
                          ? t('terms version restore')
                          : t('terms version save')}
                      {' · '}
                      {t('terms version number', { n: version.revision })}
                    </p>
                    <p className="text-sm text-slate-600">
                      {version.savedByEmail || version.savedByUid}
                      {' · '}
                      {formatSavedAt(version.savedAt, languageHint)}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {canManage && panel === 'version' && selectedVersion && (
          <div className="border-t border-slate-200 pt-4 space-y-3" data-terms-panel="version">
            <p className="text-sm text-slate-600">
              {selectedVersion.savedByEmail || selectedVersion.savedByUid}
              {' · '}
              {formatSavedAt(selectedVersion.savedAt, languageHint)}
            </p>
            <TermsMarkdown content={selectedVersion.content} />
          </div>
        )}
      </div>

      {canManage && (panel === 'edit' || panel === 'preview' || panel === 'version') && (
        <div
          className="fixed inset-x-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur px-3 pt-3"
          style={actionBarStyle}
        >
          <div className="container mx-auto max-w-4xl flex flex-col sm:flex-row gap-2">
            {panel === 'edit' && (
              <>
                <button
                  type="button"
                  onClick={() => void leaveEdit('read')}
                  className="min-h-12 flex-1 bg-slate-200 text-black font-bold py-3 px-4 rounded-lg"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => setPanel('preview')}
                  className="min-h-12 flex-1 bg-white border border-purple-600 text-purple-700 font-bold py-3 px-4 rounded-lg"
                >
                  {t('terms preview action')}
                </button>
                <button
                  type="button"
                  disabled={saving || !dirty}
                  onClick={() => void persist(draft, 'save')}
                  className="min-h-12 flex-1 bg-purple-600 text-white font-bold py-3 px-4 rounded-lg disabled:opacity-50"
                >
                  {t('save changes')}
                </button>
              </>
            )}
            {panel === 'preview' && (
              <>
                <button
                  type="button"
                  onClick={() => setPanel('edit')}
                  className="min-h-12 flex-1 bg-slate-200 text-black font-bold py-3 px-4 rounded-lg"
                >
                  {t('terms back to editor')}
                </button>
                <button
                  type="button"
                  disabled={saving || !dirty}
                  onClick={() => void persist(draft, 'save')}
                  className="min-h-12 flex-1 bg-purple-600 text-white font-bold py-3 px-4 rounded-lg disabled:opacity-50"
                >
                  {t('save changes')}
                </button>
              </>
            )}
            {panel === 'version' && selectedVersion && (
              <>
                <button
                  type="button"
                  onClick={() => setPanel('history')}
                  className="min-h-12 flex-1 bg-slate-200 text-black font-bold py-3 px-4 rounded-lg"
                >
                  {t('terms back to history')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void restoreVersion(selectedVersion)}
                  className="min-h-12 flex-1 bg-purple-600 text-white font-bold py-3 px-4 rounded-lg disabled:opacity-50"
                >
                  {t('terms restore action')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminTermsEditScreen;
