import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  RotateCcw,
  Smartphone,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import {
  auth,
  AuthActionError,
  clearRememberedUsername,
  ConfirmationResult,
  confirmPhoneVerificationCode,
  ensureDefaultAdminBootstrapped,
  firebaseProjectId,
  formatPhoneToE164,
  getRememberedUsername,
  isValidE164Phone,
  mapAuthErrorToArabic,
  normalizeUsernameInput,
  RecaptchaVerifier,
  registerWithUsernamePassword,
  requestPasswordResetByEmail,
  sendPhoneVerificationCode,
  signInWithUsernamePassword,
} from '../firebase';
import { FIELD_LIMITS, FIELD_PATTERNS, FIXED_CURRENCY_LABEL } from '../types';

type AuthMethod = 'phone' | 'credentials';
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

export const LoginView: React.FC = () => {
  const [authMethod, setAuthMethod] = useState<AuthMethod>('phone');
  const [mode, setMode] = useState<CredentialsMode>('login');
  const [recoveryTab, setRecoveryTab] = useState<RecoveryTab>('password');

  // Phone auth state
  const [countryCode, setCountryCode] = useState('+973');
  const [phoneInput, setPhoneInput] = useState('');
  const [formattedPhone, setFormattedPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<AuthActionError | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

  // Username/password state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AuthActionError | null>(null);

  // Recovery flow state
  const [recoveryInput, setRecoveryInput] = useState('');
  const [recoverySending, setRecoverySending] = useState(false);
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoveryError, setRecoveryError] = useState<AuthActionError | null>(null);
  const [rememberedUsername, setRememberedUsername] = useState<string | null>(() =>
    getRememberedUsername()
  );

  const providersConsoleUrl = `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`;
  const usersConsoleUrl = `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/users`;
  const settingsConsoleUrl = `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`;
  const credentialsConsoleUrl = `https://console.cloud.google.com/apis/credentials?project=${firebaseProjectId}`;

  // Trigger idempotent server-side initialization of the default admin account (if configured via env)
  useEffect(() => {
    void ensureDefaultAdminBootstrapped();
  }, []);

  const renderErrorTroubleshooting = (err: AuthActionError) => (
    <>
      {err.needsConsoleEnable === 'phone' && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-slate-900">
            لتفعيل الدخول برقم الهاتف (مرة واحدة فقط):
          </p>
          <ol className="list-decimal pr-4 space-y-1">
            <li>افتح صفحة مزودي تسجيل الدخول في وحدة تحكم Firebase.</li>
            <li>
              اضغط على <strong>Add new provider</strong> ثم اختر <strong>Phone</strong>.
            </li>
            <li>
              فعّل خيار <strong>Enable</strong> واضغط <strong>Save</strong>، ثم أعد المحاولة هنا.
            </li>
          </ol>
          <a
            href={providersConsoleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4 pt-1"
          >
            <span>فتح إعدادات Phone في Firebase Console</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {err.needsConsoleEnable === 'email' && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-slate-900">
            لتفعيل الدخول باسم المستخدم وكلمة المرور (مرة واحدة فقط):
          </p>
          <ol className="list-decimal pr-4 space-y-1">
            <li>افتح صفحة مزودي تسجيل الدخول في وحدة تحكم Firebase.</li>
            <li>
              اضغط على <strong>Add new provider</strong> ثم اختر <strong>Email/Password</strong>.
            </li>
            <li>
              فعّل خيار <strong>Enable</strong> واضغط <strong>Save</strong>، ثم أعد المحاولة هنا.
            </li>
          </ol>
          <a
            href={providersConsoleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4 pt-1"
          >
            <span>فتح إعدادات Authentication في Firebase Console</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {err.needsAuthorizedDomain && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p>
            أضف النطاق{' '}
            <span className="font-mono font-semibold text-slate-900" dir="ltr">
              {window.location.hostname}
            </span>{' '}
            ضمن <strong>Authorized domains</strong> في Firebase:
          </p>
          <a
            href={settingsConsoleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
          >
            <span>فتح إعدادات النطاقات المصرح بها</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {err.needsReferrerConfig && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-slate-900">
            للسماح بتسجيل الدخول من نطاق Vercel:
          </p>
          <ol className="list-decimal pr-4 space-y-1">
            <li>افتح صفحة Credentials في Google Cloud Console واختر مفتاح Browser API Key.</li>
            <li>
              ضمن <strong>Website restrictions</strong> أضف النطاق:{' '}
              <span className="font-mono font-semibold text-slate-900" dir="ltr">
                https://{window.location.hostname}/*
              </span>
            </li>
            <li>
              أضف أيضاً{' '}
              <span className="font-mono font-semibold text-slate-900" dir="ltr">
                {window.location.hostname}
              </span>{' '}
              في Firebase Authorized domains.
            </li>
          </ol>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={credentialsConsoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
            >
              <span>إعدادات API Key</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={settingsConsoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
            >
              <span>النطاقات المصرح بها</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {err.needsApiKeyConfig && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1 leading-relaxed">
          <p>
            تحقق من قيمة <span className="font-mono font-semibold" dir="ltr">VITE_FIREBASE_API_KEY</span>{' '}
            ومتغيرات Firebase في إعدادات مشروع Vercel ثم أعد النشر (Redeploy).
          </p>
        </div>
      )}

      {err.needsBillingOrTestPhone && (
        <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p>
            للتجربة المجانية بدون رسائل SMS مدفوعة، افتح إعدادات{' '}
            <strong>Phone</strong> وأضف رقمك تحت{' '}
            <strong>Phone numbers for testing</strong> مع رمز تحقق تختاره بنفسك.
          </p>
          <a
            href={providersConsoleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
          >
            <span>فتح إعدادات Phone في Firebase Console</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {err.errorCode && (
        <p className="text-[11px] font-mono text-red-700/80 pt-1 text-left" dir="ltr">
          {err.errorCode}
        </p>
      )}
    </>
  );

  // Cooldown timer for SMS resend
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // Clean up reCAPTCHA instance on unmount
  useEffect(() => {
    return () => {
      if (recaptchaVerifierRef.current) {
        try {
          recaptchaVerifierRef.current.clear();
        } catch {
          // ignore cleanup error
        }
        recaptchaVerifierRef.current = null;
      }
    };
  }, []);

  const resetRecaptcha = () => {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // ignore clear error
      }
      recaptchaVerifierRef.current = null;
    }
    if (recaptchaContainerRef.current) {
      recaptchaContainerRef.current.innerHTML = '';
    }
  };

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

    if (!recaptchaContainerRef.current) {
      setPhoneError({ message: 'تعذّر تهيئة التحقق الأمني. يرجى إعادة المحاولة.' });
      return;
    }

    setPhoneBusy(true);
    try {
      resetRecaptcha();
      const verifier = new RecaptchaVerifier(auth, recaptchaContainerRef.current, {
        size: 'invisible',
        'expired-callback': () => {
          resetRecaptcha();
        },
      });
      recaptchaVerifierRef.current = verifier;

      const result = await sendPhoneVerificationCode(e164, verifier);
      setConfirmationResult(result);
      setFormattedPhone(e164);
      setOtpCode('');
      setResendCooldown(60);
    } catch (err) {
      resetRecaptcha();
      setPhoneError(mapAuthErrorToArabic(err, 'phone'));
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleVerifyPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;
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
      await confirmPhoneVerificationCode(confirmationResult, cleanCode);
    } catch (err) {
      setPhoneError(mapAuthErrorToArabic(err, 'phone'));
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
      return `اسم المستخدم يجب أن يتكون من ${FIELD_LIMITS.USERNAME_MIN} إلى ${FIELD_LIMITS.USERNAME_MAX} حرفاً إنجليزياً أو أرقاماً (مثل: majdi أو name@gmail.com) بدون مسافات.`;
    }
    return null;
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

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
        await registerWithUsernamePassword(username, password);
      }
    } catch (err) {
      setError(mapAuthErrorToArabic(err, 'email'));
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
    if (!cleaned) {
      setRecoveryError({ message: 'يرجى إدخال البريد الإلكتروني المسجل به الحساب.' });
      return;
    }

    if (!cleaned.includes('@') || cleaned.endsWith('@familyfund.local')) {
      setRecoveryError({
        message:
          'لإرسال رابط إعادة التعيين تلقائياً عبر البريد، يرجى إدخال البريد الإلكتروني الحقيقي المسجل به الحساب. إذا كان حسابك باسم مستخدم قصير بدون بريد إلكتروني، يمكنك إعادة تعيين كلمة المرور من لوحة تحكم Firebase أدناه.',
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
      setRecoveryError(mapAuthErrorToArabic(err, 'email'));
    } finally {
      setRecoverySending(false);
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
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-stretch">
          {/* Auth Card */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-center">
            {/* Primary Method Switcher (hidden while inside recovery sub-screen) */}
            {!(authMethod === 'credentials' && mode === 'recovery') && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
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
              </div>
            )}

            {/* Invisible reCAPTCHA container kept mounted for Phone Auth */}
            <div ref={recaptchaContainerRef} />

            {/* ================= PHONE AUTH FLOW ================= */}
            {authMethod === 'phone' ? (
              <div className="space-y-5">
                <div>
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    {confirmationResult ? 'أدخل رمز التحقق' : 'الدخول أو التسجيل برقم الهاتف'}
                  </h1>
                  <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                    {confirmationResult
                      ? `أرسلنا رسالة نصية (SMS) تحتوي على رمز من 6 أرقام إلى الرقم:`
                      : 'أدخل رقم هاتفك لاستلام رمز تحقق عبر رسالة نصية (SMS) للدخول أو إنشاء حسابك تلقائياً.'}
                  </p>
                  {confirmationResult && (
                    <p className="text-sm font-mono font-bold text-slate-900 mt-1" dir="ltr">
                      {formattedPhone}
                    </p>
                  )}
                </div>

                {phoneError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-2.5 text-sm text-red-800">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                      <span>{phoneError.message}</span>
                    </div>
                    {renderErrorTroubleshooting(phoneError)}
                  </div>
                )}

                {!confirmationResult ? (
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
                      <p className="text-xs text-slate-500 mt-1">
                        إذا كان رقمك مسجلاً مسبقاً سيتم تسجيل دخولك، وإلا سيُنشأ حساب جديد لك مباشرة.
                      </p>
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
                          setConfirmationResult(null);
                          setOtpCode('');
                          setPhoneError(null);
                          resetRecaptcha();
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
              /* ================= RECOVERY FLOW ================= */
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
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 space-y-2.5 text-xs sm:text-sm text-red-800 leading-relaxed">
                        <div className="flex items-start gap-2.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                          <span>{recoveryError.message}</span>
                        </div>
                        {renderErrorTroubleshooting(recoveryError)}
                      </div>
                    )}

                    {recoverySent && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs sm:text-sm text-emerald-900 space-y-1.5 leading-relaxed">
                        <div className="flex items-center gap-2 font-semibold text-emerald-800">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>تم إرسال طلب الاستعادة</span>
                        </div>
                        <p>
                          إذا كان البريد الإلكتروني مسجلاً في النظام، فقد تم إرسال رابط إعادة تعيين
                          كلمة المرور إليه. يرجى فحص البريد الوارد ومجلد الرسائل غير المرغوب فيها.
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
                            placeholder="name@gmail.com"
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

                    <div className="pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-600 leading-relaxed">
                      <p className="font-semibold text-slate-800">
                        هل أنشأت الحساب باسم مستخدم قصير بدون بريد إلكتروني؟
                      </p>
                      <p>
                        يمكن لصاحب المشروع إعادة تعيين كلمة المرور أو إدارة الحساب من قائمة
                        المستخدمين في لوحة تحكم Firebase:
                      </p>
                      <a
                        href={usersConsoleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
                      >
                        <span>فتح قائمة المستخدمين في Firebase Console</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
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
                            aria-label="مسح الاسم المحفوظ من الجهاز"
                            className="h-10 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 text-xs font-medium rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>مسح</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                        لا يوجد اسم مستخدم محفوظ مسبقاً على هذا المتصفح. إذا كنت قد سجّلت باستخدام
                        بريدك الإلكتروني الشخصي أو رقم هاتفك، يمكنك الدخول بهما مباشرة.
                      </div>
                    )}

                    <div className="space-y-2 text-xs text-slate-600 leading-relaxed pt-1">
                      <p className="font-semibold text-slate-800">
                        استرجاع اسم المستخدم من لوحة تحكم Firebase
                      </p>
                      <p>
                        حفاظاً على خصوصية الحسابات لا يتم عرض قائمة المستخدمين داخل البرنامج. يمكن
                        للمشرف معرفة الحسابات المسجلة من صفحة المستخدمين في Firebase:
                      </p>
                      <a
                        href={usersConsoleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-teal-800 font-semibold underline underline-offset-4"
                      >
                        <span>عرض المستخدمين المسجلين في Firebase Console</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* ================= USERNAME / PASSWORD FLOW ================= */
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
                      }}
                      className="text-xs font-semibold text-teal-800 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                    >
                      {mode === 'login' ? 'حساب جديد؟' : 'لديك حساب؟'}
                    </button>
                  </div>
                  <p className="text-sm text-slate-500 mt-1">
                    {mode === 'login'
                      ? 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور.'
                      : 'أنشئ حساباً جديداً باسم مستخدم أو بريد إلكتروني وكلمة مرور.'}
                  </p>
                </div>

                {error && (
                  <div className="mb-5 bg-red-50 border border-red-200 rounded-xl p-4 space-y-2.5 text-sm text-red-800">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                      <span>{error.message}</span>
                    </div>
                    {renderErrorTroubleshooting(error)}
                  </div>
                )}

                <form onSubmit={handleCredentialsSubmit} className="space-y-4">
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
                        placeholder="majdi أو name@gmail.com"
                        dir="ltr"
                        className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm font-mono text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {mode === 'register'
                        ? 'يُفضّل إدخال بريدك الإلكتروني الحقيقي لتتمكن من استعادة كلمة المرور تلقائياً.'
                        : 'حروف إنجليزية وأرقام أو البريد الإلكتروني المسجل.'}
                    </p>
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
                        ? 'دخول إلى الصندوق'
                        : 'إنشاء الحساب والدخول'}
                  </button>
                </form>
              </>
            )}
          </div>

          {/* Right Context Panel */}
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6 lg:pr-4">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-teal-700">
                صندوق العائلة · {FIXED_CURRENCY_LABEL}
              </p>
              <h2 className="text-3xl sm:text-4xl font-extrabold font-display text-slate-900 leading-tight">
                تابع اشتراكات العائلة الشهرية وأرسل التقارير والتذكيرات عبر واتساب
              </h2>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                سجّل دخولك برقم هاتفك (برمز تحقق SMS) أو باسم المستخدم وكلمة المرور من هاتفك أو
                جهاز الكمبيوتر لتبقى جميع الدفعات والتقارير محدثة ومحفوظة بخصوصية تامة.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
              <div className="flex items-start gap-3">
                <Users className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">مبلغ مرصود لكل فرد</p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    حدد الاشتراك الشهري بالدينار البحريني لكل فرد مع دعم الدفع الكامل أو الجزئي.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <MessageCircle className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">تذكير غير المسددين</p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    إرسال تذكير شخصي عبر واتساب لكل فرد متأخر أو رسالة جماعية للمجموعة.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <FileText className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">تقارير شهرية وفردية</p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    أصدر تقريراً لشهر أو لفترة معينة أو كشف حساب شخصي وشاركه مباشرة عبر واتساب.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Smartphone className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">مزامنة بين الهاتف والكمبيوتر</p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    بياناتك مرتبطة بحسابك الشخصي ومحمية بقواعد أمان تمنع وصول أي شخص آخر.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 text-xs text-slate-500 flex items-center justify-between">
          <span>صندوق العائلة — إدارة الاشتراكات الشهرية</span>
          <span>{FIXED_CURRENCY_LABEL}</span>
        </div>
      </footer>
    </div>
  );
};
