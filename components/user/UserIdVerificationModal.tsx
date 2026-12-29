import React, { useState } from 'react';
import { useTranslations } from '../shared/LoginScreen';

interface UserIdVerificationModalProps {
  onSubmit: (data: { idFront: string; idBack: string; selfie: string }) => void;
  onClose: () => void;
  t?: (key: string) => string;
}

type Step = 'intro' | 'id_front' | 'id_back' | 'selfie' | 'uploading' | 'done';

const UserIdVerificationModal: React.FC<UserIdVerificationModalProps> = ({ onSubmit, onClose, t: tProp }) => {
  const { t: tHook } = useTranslations();
  const t = tProp || tHook;
  const [step, setStep] = useState<Step>('intro');
  const [idFront, setIdFront] = useState<string>('');
  const [idBack, setIdBack] = useState<string>('');
  const [selfie, setSelfie] = useState<string>('');

  const capturePhoto = (setter: (v: string) => void, next: Step) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.capture = 'environment';
    input.onchange = (e: any) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onloadend = () => {
        setter(reader.result as string);
        setStep(next);
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const handleUpload = async () => {
    setStep('uploading');
    await new Promise(res => setTimeout(res, 1800));
    setStep('done');
    setTimeout(() => {
      onSubmit({ idFront, idBack, selfie });
    }, 2500);
  };

  return (
    <div className="fixed inset-0 modal-overlay bg-black/70 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 relative modal-sheet overflow-y-auto">

        {step === 'intro' && (
          <div className="text-center space-y-4">
            <div className="w-16 h-16 mx-auto bg-purple-100 rounded-full flex items-center justify-center">
              <span className="text-3xl">🪪</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_almost_ready_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_almost_ready_body')}</p>
            <ul className="text-left space-y-2 text-sm text-slate-600 bg-slate-50 p-4 rounded-lg">
              <li className="flex items-center gap-2"><span className="text-purple-500">📷</span> {t('kyc_id_front_item')}</li>
              <li className="flex items-center gap-2"><span className="text-purple-500">📷</span> {t('kyc_id_back_item')}</li>
              <li className="flex items-center gap-2"><span className="text-purple-500">🤳</span> {t('kyc_selfie_item')}</li>
            </ul>
            <button onClick={() => setStep('id_front')} className="w-full bg-purple-600 text-white font-bold py-3 px-6 rounded-xl hover:bg-purple-700 transition">
              {t('kyc_start_verification')}
            </button>
            <button onClick={onClose} className="w-full text-slate-400 text-sm hover:text-slate-600 transition">{t('kyc_do_later')}</button>
          </div>
        )}

        {step === 'id_front' && (
          <div className="text-center space-y-5">
            <div className="w-16 h-16 mx-auto bg-blue-100 rounded-full flex items-center justify-center">
              <span className="text-3xl">🪪</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_id_front_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_id_front_hint')}</p>
            {idFront ? (
              <div>
                <img src={idFront} alt={t('kyc_id_front_title')} className="w-full rounded-lg mb-3 border-2 border-green-400" />
                <button onClick={() => setStep('id_back')} className="w-full bg-green-600 text-white font-bold py-3 px-6 rounded-xl hover:bg-green-700 transition">{t('kyc_continue_to_back')}</button>
                <button onClick={() => setIdFront('')} className="w-full mt-2 text-slate-400 text-sm hover:text-slate-600">{t('kyc_retake_photo')}</button>
              </div>
            ) : (
              <button onClick={() => capturePhoto(setIdFront, 'id_back')} className="w-full border-2 border-dashed border-purple-300 bg-purple-50 text-purple-700 font-bold py-8 rounded-xl hover:border-purple-500 flex flex-col items-center gap-2">
                <span className="text-4xl">📷</span>
                <span>{t('kyc_take_front_photo')}</span>
              </button>
            )}
          </div>
        )}

        {step === 'id_back' && (
          <div className="text-center space-y-5">
            <div className="w-16 h-16 mx-auto bg-blue-100 rounded-full flex items-center justify-center">
              <span className="text-3xl">🪪</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_id_back_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_id_back_hint')}</p>
            {idBack ? (
              <div>
                <img src={idBack} alt={t('kyc_id_back_title')} className="w-full rounded-lg mb-3 border-2 border-green-400" />
                <button onClick={() => setStep('selfie')} className="w-full bg-green-600 text-white font-bold py-3 px-6 rounded-xl hover:bg-green-700 transition">{t('kyc_continue_to_selfie')}</button>
                <button onClick={() => setIdBack('')} className="w-full mt-2 text-slate-400 text-sm hover:text-slate-600">{t('kyc_retake_photo')}</button>
              </div>
            ) : (
              <button onClick={() => capturePhoto(setIdBack, 'selfie')} className="w-full border-2 border-dashed border-purple-300 bg-purple-50 text-purple-700 font-bold py-8 rounded-xl hover:border-purple-500 flex flex-col items-center gap-2">
                <span className="text-4xl">📷</span>
                <span>{t('kyc_take_back_photo')}</span>
              </button>
            )}
          </div>
        )}

        {step === 'selfie' && (
          <div className="text-center space-y-5">
            <div className="w-16 h-16 mx-auto bg-pink-100 rounded-full flex items-center justify-center">
              <span className="text-3xl">🤳</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_selfie_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_selfie_hint')}</p>
            {selfie ? (
              <div>
                <img src={selfie} alt={t('kyc_selfie_title')} className="w-full rounded-lg mb-3 border-2 border-green-400" />
                <button onClick={handleUpload} className="w-full bg-purple-600 text-white font-bold py-3 px-6 rounded-xl hover:bg-purple-700 transition">{t('kyc_upload_and_finish')}</button>
                <button onClick={() => setSelfie('')} className="w-full mt-2 text-slate-400 text-sm hover:text-slate-600">{t('kyc_retake_selfie')}</button>
              </div>
            ) : (
              <button onClick={() => capturePhoto(setSelfie, 'selfie')} className="w-full border-2 border-dashed border-pink-300 bg-pink-50 text-pink-700 font-bold py-8 rounded-xl hover:border-pink-500 flex flex-col items-center gap-2">
                <span className="text-4xl">🤳</span>
                <span>{t('kyc_take_selfie')}</span>
              </button>
            )}
          </div>
        )}

        {step === 'uploading' && (
          <div className="text-center space-y-5 py-8">
            <div className="w-16 h-16 mx-auto bg-purple-100 rounded-full flex items-center justify-center animate-pulse">
              <span className="text-3xl">⬆️</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_uploading_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_uploading_body')}</p>
          </div>
        )}

        {step === 'done' && (
          <div className="text-center space-y-5 py-4">
            <div className="w-16 h-16 mx-auto bg-green-100 rounded-full flex items-center justify-center">
              <span className="text-3xl">✅</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900">{t('kyc_done_title')}</h2>
            <p className="text-sm text-slate-500">{t('kyc_done_body')}</p>
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
              <p className="text-xs text-yellow-700">{t('kyc_review_notice')}</p>
            </div>
          </div>
        )}

        {!['intro', 'uploading', 'done'].includes(step) && (
          <div className="flex justify-center gap-2 mt-6">
            {(['id_front', 'id_back', 'selfie'] as const).map(s => (
              <div key={s} className={`h-2 rounded-full transition-all ${step === s ? 'w-5 bg-purple-600' : 'w-2 bg-slate-300'}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default UserIdVerificationModal;
