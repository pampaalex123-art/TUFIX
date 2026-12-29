import React, { useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../firebase';

interface PasswordRecoveryScreenProps {
  onBackToLogin: () => void;
  t: (key: string) => string;
}

const PasswordRecoveryScreen: React.FC<PasswordRecoveryScreenProps> = ({ onBackToLogin, t }) => {
  const [email, setEmail] = useState('');
  const [internalError, setInternalError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInternalError('');
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setInternalError(t('enter email'));
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, value);
      setSent(true);
    } catch (err: unknown) {
      const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
      // Same confirmation whether or not an account exists.
      if (code === 'auth/user-not-found') {
        setSent(true);
        return;
      }
      if (code === 'auth/invalid-email') {
        setInternalError(t('enter email'));
        return;
      }
      if (code === 'auth/too-many-requests') {
        setInternalError(t('too many reset attempts'));
        return;
      }
      setInternalError(t('password reset email failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyles = "w-full p-3 border rounded-lg bg-slate-50 border-slate-300 text-black placeholder-slate-500";

  return (
    <div className="flex items-center justify-center" style={{ minHeight: 'calc(100vh - 128px)' }}>
      <div className="max-w-md w-full bg-white p-8 rounded-xl shadow-lg">
        <button onClick={onBackToLogin} className="mb-4 text-black hover:text-purple-600 font-semibold">
            &larr; {t('back')}
        </button>
        <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-black mb-2">{t('password recovery')}</h1>
            <p className="text-black">{sent ? t('password reset email sent') : t('password recovery subtitle')}</p>
        </div>
        {internalError && <p className="text-sm text-red-500 text-center mb-4">{internalError}</p>}
        {sent ? (
          <button
            type="button"
            onClick={onBackToLogin}
            className="w-full bg-purple-600 text-white font-bold py-3.5 px-4 rounded-xl hover:bg-purple-700 shadow-md transition-all"
          >
            {t('back')}
          </button>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1">{t('email_address')}</label>
              <input
                type="email"
                name="email"
                id="email"
                placeholder={t('enter email')}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="email"
                className={inputStyles}
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-purple-600 text-white font-bold py-3.5 px-4 rounded-xl hover:bg-purple-700 shadow-md transition-all disabled:opacity-60"
            >
              {t('send reset link')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default PasswordRecoveryScreen;
