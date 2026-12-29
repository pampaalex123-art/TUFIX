import React, { useEffect, useState } from 'react';
import { useTranslations } from '../shared/LoginScreen';

interface ApprovalPopupProps {
  onStart: () => void;
  t?: (key: string, replacements?: Record<string, string | number>) => string;
}

const ApprovalPopup: React.FC<ApprovalPopupProps> = ({ onStart, t: tProp }) => {
  const { t: tHook } = useTranslations();
  const t = tProp || tHook;
  const [countdown, setCountdown] = useState(6);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          onStart();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [onStart]);

  return (
    <div className="fixed inset-0 modal-overlay bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-8 text-center space-y-5">
        <div className="w-20 h-20 mx-auto bg-green-100 rounded-full flex items-center justify-center">
          <span className="text-4xl">✅</span>
        </div>
        <h2 className="text-2xl font-bold text-slate-900">{t('approval_title')}</h2>
        <p className="text-slate-500 text-sm">{t('approval_body')}</p>
        <button
          onClick={onStart}
          className="w-full bg-gradient-to-r from-pink-500 to-purple-600 text-white font-bold py-3 px-6 rounded-xl hover:opacity-90 transition"
        >
          {t('approval_start')}
        </button>
        <p className="text-xs text-slate-400">{t('approval_auto_close', { seconds: countdown })}</p>
      </div>
    </div>
  );
};

export default ApprovalPopup;
