import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  RotateCcw,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import {
  AuthActionError,
  changeOwnPassword,
  clearRememberedUsername,
  formatPhoneToE164,
  getRememberedUsername,
  isSupabaseConfigured,
  isValidE164Phone,
  mapAuthErrorToArabic,
  normalizeUsernameInput,
  registerWithUsernamePassword,
  requestPasswordResetByEmail,
  sendPhoneOtp,
  signInWithUsernamePassword,
  verifyPhoneOtp,
} from '../supabase';
import { FIELD_LIMITS, FIELD_PATTERNS, FIXED_CURRENCY_LABEL } from '../types';

type AuthMethod = 'credentials' | 'phone';
type CredentialsMode = 'login' | 'register' | 'recovery';
type RecoveryTab = 'password' | 'username';

const COUNTRY_CODES = [
  { code: '+973', label: 'البحرين (+973)' },
  { code: '+966', label: 'السعودية (+966)' },
  { code: '+971', label: 'الإمارات (+971)' },
  { code: '+965', label: 'الكويت (+965)' },
  { code: '+974', label: 'قطر (+974)' },
  { code: '+968', label: 'عُمان (+968)' },
  { code: '+962', label: 'الأردن (+962)' },
  { code: '+20', label: 'مصر (+20)' },
  { code: '', label: 'دولة أخرى (أدخل +الرمز)' },
];

interface LoginViewProps {
  passwordRecoveryMode?: boolean;
  onRecoveryComplete?: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  passwordRecoveryMode = false,
  onRecoveryComplete,
}) => {
  const [authMethod, setAuthMethod] = useState<AuthMethod>('credentials');
  const [mode, setMode] = useState<CredentialsMode>('login');
  const [recoveryTab, setRecoveryTab] = useState<RecoveryTab>('password');

  // Phone OTP state
  const [countryCode, setCountryCode] = useState('+973');
  const [phoneInput, setPhoneInput] = useState('');
  const [formattedPhone, setFormattedPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<AuthActionError | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Username/password state
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AuthActionError | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Recovery flow state
  const [recoveryInput, setRecoveryInput] = useState('');
  const [recoverySending, setRecoverySending] = useState(false);
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoveryError, setRecoveryError] = useState<AuthActionError | null>(null);
  const [rememberedUsername, setRememberedUsername] = useState<string | null>(() =>
    getRememberedUsername()
  );

  // Password recovery link completion state
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState('');
  const [updatingRecoveryPwd, setUpdatingRecoveryPwd] = useState(false);
  const [recoveryCompleteMsg, setRecoveryCompleteMsg] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleSendPhoneCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPhoneError(null);

    const e164 = formatPhoneToE164(countryCode, phoneInput);
    if (!isValidE164Phone(e164)) {
      setPhoneError({
        message: 'يرجى إدخال رقم هاتف صحيح مع رمز الدولة (مثال: 33123456 للبحرين أو +97333123456).',
      });
      return;
    }

    setPhoneBusy(true);
    try {
      await sendPhoneOtp(e164);
      setFormattedPhone(e164);
      setOtpSent(true);
      setOtpCode('');
      setResendCooldown(60);
    } catch (err) {
      setPhoneError(mapAuthErrorToArabic(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleVerifyPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);

    const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
    const cleanCode = otpCode
      .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
      .replace(/\D/g, '');

    if (cleanCode.length !== 6) {
      setPhoneError({ message: 'يرجى إدخال رمز التحقق المكوّن من 6 أرقام.' });
      return;
    }

    setPhoneBusy(true);
    try {
      await verifyPhoneOtp(formattedPhone, cleanCode);
    } catch (err) {
      setPhoneError(mapAuthErrorToArabic(err));
    } finally {
      setPhoneBusy(false);
    }
  };

  const validateUsername = (val: string): string | null => {
    const cleaned = normalizeUsernameInput(val);
    if (!cleaned) return 'يرجى إدخال اسم المستخدم أو البريد الإلكتروني.';
    if (cleaned.includes('@')) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
        return 'صيغة البريد الإلكتروني غير صحيحة.';
      }
      return null;
    }
    if (!FIELD_PATTERNS.USERNAME.test(cleaned)) {
      return `اسم المستخدم يجب أن يتكون من ${FIELD_LIMITS.USERNAME_MIN} إلى ${FIELD_LIMITS.USERNAME_MAX} حرفاً إنجليزياً أو أرقاماً بدون مسافات.`;
    }
    return null;
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    const usernameError = validateUsername(username);
    if (usernameError) {
      setError({ message: usernameError });
      return;
    }

    if (password.length < FIELD_LIMITS.PASSWORD_MIN) {
      setError({
        message: `كلمة المرور يجب أن تتكون من ${FIELD_LIMITS.PASSWORD_MIN} أحرف على الأقل.`,
      });
      return;
    }

    if (mode === 'register' && password !== confirmPassword) {
      setError({ message: 'كلمتا المرور غير متطابقتين.' });
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await signInWithUsernamePassword(username, password);
      } else {
        const res = await registerWithUsernamePassword(username, password, fullName);
        if (res.needsEmailConfirmation) {
          setInfoMessage(
            'تم إنشاء الحساب بنجاح! يرجى فتح بريدك الإلكتروني والضغط على رابط التأكيد ثم تسجيل الدخول.'
          );
          setMode('login');
        }
      }
    } catch (err) {
      setError(mapAuthErrorToArabic(err));
    } finally {
      setSubmitting(false);
    }
  };

  const openRecovery = (initialTab: RecoveryTab = 'password') => {
    setAuthMethod('credentials');
    setMode('recovery');
    setRecoveryTab(initialTab);
    setRecoveryError(null);
    setRecoverySent(false);
    setRememberedUsername(getRememberedUsername());
    if (username.includes('@')) {
      setRecoveryInput(username.trim());
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setRecoverySent(false);

    const cleaned = normalizeUsernameInput(recoveryInput);
    if (!cleaned || !cleaned.includes('@') || cleaned.endsWith('@familyfund.local')) {
      setRecoveryError({
        message:
          'لإرسال رابط إعادة التعيين عبر البريد، أدخل البريد الإلكتروني الحقيقي المسجل بالحساب. للحسابات القصيرة بدون بريد إلكتروني، يمكن لمدير النظام تعيين كلمة مرور جديدة من لوحة الإدارة داخل التطبيق.',
      });
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      setRecoveryError({ message: 'صيغة البريد الإلكتروني غير صحيحة.' });
      return;
    }

    setRecoverySending(true);
    try {
      await requestPasswordResetByEmail(cleaned);
      setRecoverySent(true);
    } catch (err) {
      setRecoveryError(mapAuthErrorToArabic(err));
    } finally {
      setRecoverySending(false);
    }
  };

  const handleCompletePasswordRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newRecoveryPassword.length < FIELD_LIMITS.PASSWORD_MIN) {
      setError({
        message: `كلمة المرور يجب أن تكون ${FIELD_LIMITS.PASSWORD_MIN} أحرف على الأقل.`,
      });
      return;
    }
    if (newRecoveryPassword !== confirmRecoveryPassword) {
      setError({ message: 'كلمتا المرور غير متطابقتين.' });
      return;
    }

    setUpdatingRecoveryPwd(true);
    try {
      await changeOwnPassword(newRecoveryPassword);
      setRecoveryCompleteMsg('تم تحديث كلمة المرور بنجاح.');
      if (onRecoveryComplete) {
        onRecoveryComplete();
      }
    } catch (err) {
      setError(mapAuthErrorToArabic(err));
    } finally {
      setUpdatingRecoveryPwd(false);
    }
  };

  const handleUseRememberedUsername = () => {
    if (!rememberedUsername) return;
    if (rememberedUsername.startsWith('+')) {
      setCountryCode('');
      setPhoneInput(rememberedUsername);
      setAuthMethod('phone');
      setPhoneError(null);
      return;
    }
    setUsername(rememberedUsername);
    setMode('login');
    setError(null);
  };

  const handleClearRememberedUsername = () => {
    clearRememberedUsername();
    setRememberedUsername(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between" dir="rtl">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <span className="text-xl font-extrabold font-display text-teal-800 whitespace-nowrap shrink-0">
            صندوق العائلة
          </span>
          <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
            إدارة الاشتراكات الشهرية · {FIXED_CURRENCY_LABEL}
          </span>
          {!passwordRecoveryMode && (
            <button
              type="button"
              onClick={() => {
                if (authMethod === 'phone') {
                  setAuthMethod('credentials');
                  setMode('login');
                } else {
                  setAuthMethod('phone');
                }
                setError(null);
                setPhoneError(null);
              }}
              className="text-sm font-medium text-teal-800 hover:text-teal-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {authMethod === 'phone' ? 'الدخول باسم المستخدم' : 'الدخول برقم الهاتف'}
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-stretch">
          {/* Auth Card */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-center">
            {!isSupabaseConfigured ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5 text-amber-800">
                  <Database className="w-6 h-6 shrink-0" />
                  <h1 className="text-xl font-extrabold font-display">
                    يلزم استكمال ربط Supabase
                  </h1>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  التطبيق يعمل بقاعدة بيانات Supabase السحابية الدائمة بدون أي بيانات تجريبية
                  مخزنة محلياً. لتفعيل تسجيل الدخول وتشغيل النظام:
                </p>
                <ol className="list-decimal pr-5 space-y-2 text-xs text-slate-700 leading-relaxed">
                  <li>
                    نفّذ محتوى الملف <span className="font-mono font-bold">supabase_setup.sql</span>{' '}
                    داخل <strong>Supabase SQL Editor</strong>.
                  </li>
                  <li>
                    أضف المتغيرات <span className="font-mono font-semibold">VITE_SUPABASE_URL</span>{' '}
                    و <span className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</span>{' '}
                    (ومفاتيح الخادم في Vercel).
                  </li>
                  <li>أعد تحميل الصفحة وسجّل أول حساب ليحصل تلقائياً على صلاحية مدير النظام.</li>
                </ol>
              </div>
            ) : passwordRecoveryMode ? (
              <div className="space-y-5">
                <div>
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    تعيين كلمة مرور جديدة
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    أدخل كلمة المرور الجديدة لحسابك في صندوق العائلة.
                  </p>
                </div>

                {error && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                    <span>{error.message}</span>
                  </div>
                )}

                {recoveryCompleteMsg && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm text-emerald-900 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                    <span>{recoveryCompleteMsg}</span>
                  </div>
                )}

                <form onSubmit={handleCompletePasswordRecovery} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      كلمة المرور الجديدة
                    </label>
                    <input
                      type="password"
                      required
                      minLength={FIELD_LIMITS.PASSWORD_MIN}
                      value={newRecoveryPassword}
                      onChange={(e) => setNewRecoveryPassword(e.target.value)}
                      dir="ltr"
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      تأكيد كلمة المرور الجديدة
                    </label>
                    <input
                      type="password"
                      required
                      minLength={FIELD_LIMITS.PASSWORD_MIN}
                      value={confirmRecoveryPassword}
                      onChange={(e) => setConfirmRecoveryPassword(e.target.value)}
                      dir="ltr"
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-left"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={updatingRecoveryPwd}
                    className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    {updatingRecoveryPwd ? 'جارٍ الحفظ...' : 'حفظ كلمة المرور والدخول'}
                  </button>
                </form>
              </div>
            ) : (
              <>
                {!(authMethod === 'credentials' && mode === 'recovery') && (
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod('credentials');
                        setError(null);
                      }}
                      className={`h-10 px-2 text-xs sm:text-sm font-medium rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        authMethod === 'credentials'
                          ? 'bg-white text-slate-900 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <User className="w-4 h-4 shrink-0" />
                      <span>اسم المستخدم</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod('phone');
                        setPhoneError(null);
                      }}
                      className={`h-10 px-2 text-xs sm:text-sm font-medium rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        authMethod === 'phone'
                          ? 'bg-white text-slate-900 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>رقم الهاتف</span>
                    </button>
                  </div>
                )}

                {authMethod === 'phone' ? (
                  <div className="space-y-5">
                    <div>
                      <h1 className="text-2xl font-extrabold font-display text-slate-900">
                        {otpSent ? 'أدخل رمز التحقق' : 'الدخول أو التسجيل برقم الهاتف'}
                      </h1>
                      <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                        {otpSent
                          ? 'أرسلنا رسالة نصية (SMS) تحتوي على رمز من 6 أرقام إلى الرقم:'
                          : 'أدخل رقم هاتفك لاستلام رمز تحقق عبر رسالة نصية (SMS) عبر Supabase Auth.'}
                      </p>
                      {otpSent && (
                        <p className="text-sm font-mono font-bold text-slate-900 mt-1" dir="ltr">
                          {formattedPhone}
                        </p>
                      )}
                    </div>

                    {phoneError && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                        <span>{phoneError.message}</span>
                      </div>
                    )}

                    {!otpSent ? (
                      <form onSubmit={handleSendPhoneCode} className="space-y-4">
                        <div>
                          <label
                            htmlFor="phone-country"
                            className="block text-sm font-medium text-slate-700 mb-1.5"
                          >
                            رمز الدولة
                          </label>
                          <select
                            id="phone-country"
                            value={countryCode}
                            onChange={(e) => setCountryCode(e.target.value)}
                            className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                          >
                            {COUNTRY_CODES.map((c) => (
                              <option key={c.label} value={c.code}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="auth-phone"
                            className="block text-sm font-medium text-slate-700 mb-1.5"
                          >
                            رقم الهاتف
                          </label>
                          <div className="relative">
                            <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-phone"
                              type="tel"
                              inputMode="tel"
                              autoComplete="tel-national"
                              required
                              maxLength={20}
                              value={phoneInput}
                              onChange={(e) => setPhoneInput(e.target.value)}
                              placeholder={countryCode === '+973' ? '33123456' : '+97333123456'}
                              dir="ltr"
                              className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={phoneBusy}
                          className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                        >
                          {phoneBusy ? 'جارٍ إرسال رمز التحقق...' : 'إرسال رمز التحقق (SMS)'}
                        </button>
                      </form>
                    ) : (
                      <form onSubmit={handleVerifyPhoneCode} className="space-y-4">
                        <div>
                          <label
                            htmlFor="auth-otp"
                            className="block text-sm font-medium text-slate-700 mb-1.5"
                          >
                            رمز التحقق (6 أرقام)
                          </label>
                          <div className="relative">
                            <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-otp"
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              required
                              maxLength={6}
                              value={otpCode}
                              onChange={(e) => setOtpCode(e.target.value)}
                              placeholder="000000"
                              dir="ltr"
                              className="w-full h-12 pr-10 pl-4 rounded-lg border border-slate-300 text-lg font-mono font-bold tracking-[0.35em] text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={phoneBusy}
                          className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                        >
                          {phoneBusy ? 'جارٍ التحقق...' : 'تأكيد الرمز والدخول'}
                        </button>

                        <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                          <button
                            type="button"
                            disabled={phoneBusy || resendCooldown > 0}
                            onClick={() => void handleSendPhoneCode()}
                            className="inline-flex items-center gap-1.5 text-teal-800 hover:text-teal-900 disabled:text-slate-400 font-medium py-2 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>
                              {resendCooldown > 0
                                ? `إعادة الإرسال بعد ${resendCooldown} ثانية`
                                : 'إعادة إرسال الرمز'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={phoneBusy}
                            onClick={() => {
                              setOtpSent(false);
                              setOtpCode('');
                              setPhoneError(null);
                            }}
                            className="text-slate-600 hover:text-slate-900 font-medium py-2 cursor-pointer"
                          >
                            تغيير الرقم
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ) : mode === 'recovery' ? (
                  <div className="space-y-5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setRecoveryError(null);
                        setRecoverySent(false);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer min-h-[36px]"
                    >
                      <ArrowRight className="w-4 h-4" />
                      <span>العودة إلى تسجيل الدخول</span>
                    </button>

                    <div>
                      <h1 className="text-2xl font-extrabold font-display text-slate-900">
                        استعادة الحساب
                      </h1>
                      <p className="text-sm text-slate-500 mt-1">
                        اختر نوع المساعدة المطلوبة لاستعادة الوصول إلى صندوق العائلة.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryTab('password');
                          setRecoveryError(null);
                          setRecoverySent(false);
                        }}
                        className={`h-10 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                          recoveryTab === 'password'
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        نسيت كلمة المرور
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryTab('username');
                          setRecoveryError(null);
                          setRecoverySent(false);
                          setRememberedUsername(getRememberedUsername());
                        }}
                        className={`h-10 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                          recoveryTab === 'username'
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        نسيت اسم المستخدم
                      </button>
                    </div>

                    {recoveryTab === 'password' ? (
                      <div className="space-y-4">
                        {recoveryError && (
                          <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs sm:text-sm text-red-800 flex items-start gap-2.5 leading-relaxed">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                            <span>{recoveryError.message}</span>
                          </div>
                        )}

                        {recoverySent && (
                          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs sm:text-sm text-emerald-900 space-y-1.5 leading-relaxed">
                            <div className="flex items-center gap-2 font-semibold text-emerald-800">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>تم إرسال طلب الاستعادة</span>
                            </div>
                            <p>
                              إذا كان البريد الإلكتروني مسجلاً في النظام، فقد تم إرسال رابط إعادة
                              تعيين كلمة المرور إليه.
                            </p>
                          </div>
                        )}

                        <form onSubmit={handlePasswordResetSubmit} className="space-y-3.5">
                          <div>
                            <label
                              htmlFor="recovery-email"
                              className="block text-sm font-medium text-slate-700 mb-1.5"
                            >
                              البريد الإلكتروني المسجل
                            </label>
                            <div className="relative">
                              <Mail className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="recovery-email"
                                type="email"
                                autoComplete="email"
                                required
                                maxLength={80}
                                value={recoveryInput}
                                onChange={(e) => setRecoveryInput(e.target.value)}
                                placeholder="name@example.com"
                                dir="ltr"
                                className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm font-mono text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                              />
                            </div>
                          </div>

                          <button
                            type="submit"
                            disabled={recoverySending}
                            className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                          >
                            {recoverySending ? 'جارٍ الإرسال...' : 'إرسال رابط إعادة تعيين كلمة المرور'}
                          </button>
                        </form>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {rememberedUsername ? (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                            <p className="text-xs font-medium text-slate-600">
                              آخر حساب تم الدخول به على هذا الجهاز:
                            </p>
                            <p
                              className="text-base font-mono font-bold text-slate-900 break-all"
                              dir="ltr"
                            >
                              {rememberedUsername}
                            </p>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={handleUseRememberedUsername}
                                className="flex-1 h-10 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                              >
                                استخدام هذا الحساب للدخول
                              </button>
                              <button
                                type="button"
                                onClick={handleClearRememberedUsername}
                                className="h-10 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 text-xs font-medium rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>مسح</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                            لا يوجد اسم مستخدم محفوظ على هذا المتصفح. يمكنك التواصل مع مدير النظام
                            لمراجعة اسم المستخدم الخاص بك أو تسجيل الدخول برقم الهاتف أو البريد الإلكتروني.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="mb-5">
                      <div className="flex items-center justify-between gap-2">
                        <h1 className="text-2xl font-extrabold font-display text-slate-900">
                          {mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب جديد'}
                        </h1>
                        <button
                          type="button"
                          onClick={() => {
                            setMode(mode === 'login' ? 'register' : 'login');
                            setError(null);
                            setInfoMessage(null);
                          }}
                          className="text-xs font-semibold text-teal-800 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                        >
                          {mode === 'login' ? 'إنشاء حساب جديد' : 'لديك حساب بالفعل؟'}
                        </button>
                      </div>
                      <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                        {mode === 'login'
                          ? 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور.'
                          : 'أنشئ حساباً جديداً (يحصل أول مستخدم على صلاحية مدير النظام تلقائياً).'}
                      </p>
                    </div>

                    {infoMessage && (
                      <div className="mb-4 bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm text-emerald-900 flex items-start gap-2.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                        <span>{infoMessage}</span>
                      </div>
                    )}

                    {error && (
                      <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                        <span>{error.message}</span>
                      </div>
                    )}

                    <form onSubmit={handleCredentialsSubmit} className="space-y-4">
                      {mode === 'register' && (
                        <div>
                          <label
                            htmlFor="auth-fullname"
                            className="block text-sm font-medium text-slate-700 mb-1.5"
                          >
                            الاسم الكامل
                          </label>
                          <input
                            id="auth-fullname"
                            type="text"
                            maxLength={80}
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="مثال: مجدي محمد"
                            className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                          />
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="auth-username"
                          className="block text-sm font-medium text-slate-700 mb-1.5"
                        >
                          اسم المستخدم أو البريد الإلكتروني
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-username"
                            type="text"
                            autoComplete="username"
                            required
                            maxLength={64}
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="username أو name@example.com"
                            dir="ltr"
                            className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm font-mono text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-password"
                          className="block text-sm font-medium text-slate-700 mb-1.5"
                        >
                          كلمة المرور
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                            required
                            minLength={FIELD_LIMITS.PASSWORD_MIN}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            dir="ltr"
                            className="w-full h-11 pr-10 pl-11 rounded-lg border border-slate-300 text-sm text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="absolute left-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>

                        {mode === 'login' && (
                          <div className="flex justify-end mt-1">
                            <button
                              type="button"
                              onClick={() => openRecovery('password')}
                              className="text-xs font-medium text-teal-800 hover:text-teal-900 hover:underline underline-offset-4 py-2 cursor-pointer"
                            >
                              نسيت اسم المستخدم أو كلمة المرور؟
                            </button>
                          </div>
                        )}
                      </div>

                      {mode === 'register' && (
                        <div>
                          <label
                            htmlFor="auth-confirm-password"
                            className="block text-sm font-medium text-slate-700 mb-1.5"
                          >
                            تأكيد كلمة المرور
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-confirm-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              required
                              minLength={FIELD_LIMITS.PASSWORD_MIN}
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="••••••••"
                              dir="ltr"
                              className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                            />
                          </div>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full h-12 mt-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                      >
                        {submitting
                          ? 'جارٍ التحقق...'
                          : mode === 'login'
                            ? 'تسجيل الدخول'
                            : 'إنشاء الحساب'}
                      </button>
                    </form>
                  </>
                )}
              </>
            )}
          </div>

          {/* Showcase / Product Summary Panel */}
          <div className="lg:col-span-7 flex flex-col justify-center space-y-8 py-2">
            <div className="space-y-4">
              <h2 className="text-3xl sm:text-4xl font-extrabold font-display text-slate-900 leading-tight">
                نظام سحابي مشترك لإدارة صندوق العائلة في أي وقت ومن أي جهاز
              </h2>
              <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                منصة متكاملة مبنية على Supabase وPostgreSQL لمتابعة اشتراكات أفراد العائلة
                بالدينار البحريني، مع مزامنة فورية بين المستخدمين وصلاحيات دقيقة وإيصالات محفوظة
                بأمان.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <Users className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">تعدد المستخدمين والصلاحيات</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  أدوار واضحة (مدير نظام، مشرف، ومستخدم للقراءة فقط) مع حماية البيانات بسياسات
                  RLS.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <ShieldCheck className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">قاعدة بيانات سحابية وسجل تدقيق</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  حفظ دائم في PostgreSQL مع تسجيل تلقائي لكل عملية إضافة أو تعديل أو حذف والنسخ
                  الاحتياطي.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <MessageCircle className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">تذكيرات وتقارير واتساب</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  تذكير فردي وجماعي بنقرة واحدة مع إرسال التقارير الشهرية والفردية وطباعتها وتصديرها
                  لإكسل.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <FileText className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">مرفقات وإيصالات خاصة</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  رفع إيصالات التحويل والوثائق داخل حاوية تخزين خاصة محمية بروابط موقّتة.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 px-6 text-center text-xs text-slate-500">
        صندوق العائلة · بيانات محفوظة سحابياً عبر Supabase PostgreSQL
      </footer>
    </div>
  );
};
