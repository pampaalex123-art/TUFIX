import React, { useState } from 'react';
import { COUNTRY_CODES } from '../../constants';

interface PasswordRecoveryScreenProps {
  error: string;
  onSendCode: (emailOrPhone: string) => boolean;
  onVerifyCode: (code: string) => boolean;
  onResetPassword: (password: string) => boolean | Promise<boolean>;
  onBackToLogin: () => void;
  t: (key: string) => string;
}

const PasswordRecoveryScreen: React.FC<PasswordRecoveryScreenProps> = ({ error, onSendCode, onVerifyCode, onResetPassword, onBackToLogin, t }) => {
  const [stage, setStage] = useState<'selection' | 'input' | 'code' | 'reset'>('selection');
  const [method, setMethod] = useState<'email' | 'phone' | null>(null);
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [countryCode, setCountryCode] = useState('+1');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [internalError, setInternalError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const handleSendCode = (e: React.FormEvent) => {
    e.preventDefault();
    setInternalError('');
    const valueToSend = method === 'phone' ? `${countryCode}${emailOrPhone}` : emailOrPhone;
    if (onSendCode(valueToSend)) {
        setStage('code');
    }
  };
  
  const handleVerifyCode = (e: React.FormEvent) => {
    e.preventDefault();
    setInternalError('');
    if (onVerifyCode(code)) {
        setStage('reset');
    }
  };

  const handleResetPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setInternalError(t('passwords do not match'));
      return;
    }
    setInternalError('');
    onResetPassword(password);
  };
  
  const inputStyles = "w-full p-3 border rounded-lg bg-slate-50 border-slate-300 text-black";

  const renderStage = () => {
    switch (stage) {
      case 'selection':
        return (
          <div className="space-y-4">
            <p className="text-slate-600 text-center mb-6">{t('choose recovery method')}</p>
            <button 
              onClick={() => { setMethod('email'); setStage('input'); }}
              className="w-full flex items-center justify-between p-4 border rounded-xl bg-slate-50 border-slate-200 hover:border-purple-500 hover:bg-purple-50 transition-all group"
            >
              <div className="flex items-center">
                <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center mr-4 group-hover:bg-purple-200">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                </div>
                <span className="font-semibold text-slate-800">{t('recover via email')}</span>
              </div>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            <button 
              onClick={() => { setMethod('phone'); setStage('input'); }}
              className="w-full flex items-center justify-between p-4 border rounded-xl bg-slate-50 border-slate-200 hover:border-purple-500 hover:bg-purple-50 transition-all group"
            >
              <div className="flex items-center">
                <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center mr-4 group-hover:bg-purple-200">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                  </svg>
                </div>
                <span className="font-semibold text-slate-800">{t('recover via phone')}</span>
              </div>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        );
      case 'input':
        return (
          <form onSubmit={handleSendCode} className="space-y-4">
            <div>
              <label htmlFor="emailOrPhone" className="block text-sm font-medium text-slate-700 mb-1">
                {method === 'email' ? t('email_address') : t('phone_number')}
              </label>
              {method === 'phone' ? (
                <div className="flex space-x-2">
                  <div>
                    <label htmlFor="countryCode" className="sr-only">{t('country_code')}</label>
                    <select 
                      name="countryCode" 
                      id="countryCode" 
                      value={countryCode} 
                      onChange={e => setCountryCode(e.target.value)} 
                      className="p-3 bg-slate-50 border border-slate-300 rounded-lg text-black focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition h-full"
                    >
                      {COUNTRY_CODES.map(c => <option key={c.code} value={c.code} className="bg-white text-black">{c.name} ({c.code})</option>)}
                    </select>
                  </div>
                  <div className="flex-grow">
                    <input 
                      type="tel" 
                      name="emailOrPhone" 
                      id="emailOrPhone" 
                      placeholder={t('enter phone')} 
                      value={emailOrPhone} 
                      onChange={e => setEmailOrPhone(e.target.value)} 
                      required 
                      className={inputStyles} 
                    />
                  </div>
                </div>
              ) : (
                <input 
                  type="email" 
                  name="emailOrPhone" 
                  id="emailOrPhone" 
                  placeholder={t('enter email')} 
                  value={emailOrPhone} 
                  onChange={e => setEmailOrPhone(e.target.value)} 
                  required 
                  className={inputStyles} 
                />
              )}
            </div>
            <button type="submit" className="w-full bg-purple-600 text-white font-bold py-3.5 px-4 rounded-xl hover:bg-purple-700 shadow-md transition-all">{t('send code')}</button>
            <button type="button" onClick={() => setStage('selection')} className="w-full text-sm text-slate-500 hover:text-purple-600 transition-all">{t('change method')}</button>
          </form>
        );
      case 'code':
        return (
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <div>
              <label htmlFor="code" className="sr-only">{t('recovery code')}</label>
              <input type="text" name="code" id="code" placeholder={t('recovery code')} value={code} onChange={e => setCode(e.target.value)} required className={inputStyles} />
            </div>
            <button type="submit" className="w-full bg-purple-600 text-white font-bold py-3 px-4 rounded-lg hover:bg-purple-700">{t('verify')}</button>
          </form>
        );
      case 'reset':
        return (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div className="relative">
              <label htmlFor="password" className="sr-only">{t('new password')}</label>
              <input 
                type={showPassword ? 'text' : 'password'} 
                name="password" 
                id="password" 
                placeholder={t('new password')} 
                value={password} 
                onChange={e => setPassword(e.target.value)} 
                required 
                className={`${inputStyles} pr-12`} 
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-purple-600 transition-colors"
                style={{ zIndex: 10 }}
              >
                {showPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0012 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.815 7.815L21 21m-3.956-3.956l-3.09-3.09m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                )}
              </button>
            </div>
            <div className="relative mt-3">
              <label htmlFor="confirmPassword" className="sr-only">{t('confirm new password')}</label>
              <input 
                type={showConfirmPassword ? 'text' : 'password'} 
                name="confirmPassword" 
                id="confirmPassword" 
                placeholder={t('confirm new password')} 
                value={confirmPassword} 
                onChange={e => setConfirmPassword(e.target.value)} 
                required 
                className={`${inputStyles} pr-12`} 
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-purple-600 transition-colors"
                style={{ zIndex: 10 }}
              >
                {showConfirmPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0012 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.815 7.815L21 21m-3.956-3.956l-3.09-3.09m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                )}
              </button>
            </div>
            <button type="submit" className="w-full bg-purple-600 text-white font-bold py-3 px-4 rounded-lg hover:bg-purple-700">{t('reset password')}</button>
          </form>
        );
    }
  };
  
  const subtitles = {
      selection: t('choose recovery method subtitle'),
      input: method === 'email' ? t('recover_email_subtitle') : t('recover_phone_subtitle'),
      code: t('recovery code sent'),
      reset: t('reset password subtitle'),
  }

  return (
    <div className="flex items-center justify-center" style={{ minHeight: 'calc(100vh - 128px)' }}>
      <div className="max-w-md w-full bg-white p-8 rounded-xl shadow-lg relative">
        <button onClick={onBackToLogin} className="absolute top-4 left-4 text-black hover:text-purple-600">
            &larr; {t('back')}
        </button>
        <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-black mb-2">{t('password recovery')}</h1>
            <p className="text-black">{subtitles[stage]}</p>
        </div>
        {(error || internalError) && <p className="text-sm text-red-500 text-center mb-4">{error || internalError}</p>}
        {renderStage()}
      </div>
    </div>
  );
};

export default PasswordRecoveryScreen;