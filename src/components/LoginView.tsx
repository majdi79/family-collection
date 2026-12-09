import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  MessageCircle,
  Phone,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import {
  AuthActionError,
  changeOwnPassword,
  clearRememberedUsername,
  fetchBootstrapStatus,
  getRememberedUsername,
  isSupabaseConfigured,
  mapAuthErrorToArabic,
  registerWithPhonePassword,
  signInWithPhoneOrUsernamePassword,
  submitPasswordRecoveryRequest,
} from '../supabase';
import { FIELD_LIMITS, FIXED_CURRENCY_LABEL } from '../types';
import {
  checkStrongPassword,
  isValidBahrainPhone,
  looksLikePhoneIdentifier,
  normalizeBahrainPhone,
} from '../utils/format';

type AuthMode = 'login' | 'register' | 'recovery';

interface LoginViewProps {
  passwordRecoveryMode?: boolean;
  onRecoveryComplete?: () => void;
  onOpenAdminSetup?: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  passwordRecoveryMode = false,
  onRecoveryComplete,
  onOpenAdminSetup,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [needsInitialAdminSetup, setNeedsInitialAdminSetup] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    void fetchBootstrapStatus()
      .then((res) => {
        if (active && res.serverReady && !res.initialized) {
          setNeedsInitialAdminSetup(true);
        }
      })
      .catch(() => {
        // ignore status check failure
      });
    return () => {
      active = false;
    };
  }, []);

  // Login / Register state
  const [fullName, setFullName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AuthActionError | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Admin-managed password recovery request state
  const [recoveryFullName, setRecoveryFullName] = useState('');
  const [recoveryPhone, setRecoveryPhone] = useState('');
  const [recoveryNote, setRecoveryNote] = useState('');
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryError, setRecoveryError] = useState<AuthActionError | null>(null);
  const [recoveryResult, setRecoveryResult] = useState<{
    verificationCode: string;
    phone: string;
    message: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [rememberedIdentifier, setRememberedIdentifier] = useState<string | null>(() =>
    getRememberedUsername()
  );

  // Password recovery completion state (e.g. if arriving from a recovery session)
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState('');
  const [updatingRecoveryPwd, setUpdatingRecoveryPwd] = useState(false);
  const [recoveryCompleteMsg, setRecoveryCompleteMsg] = useState<string | null>(null);

  const normalizedPreview = useMemo(() => {
    if (!identifier.trim()) return '';
    if (mode === 'register' || looksLikePhoneIdentifier(identifier)) {
      return normalizeBahrainPhone(identifier);
    }
    return '';
  }, [identifier, mode]);

  const recoveryNormalizedPreview = useMemo(() => {
    if (!recoveryPhone.trim()) return '';
    return normalizeBahrainPhone(recoveryPhone);
  }, [recoveryPhone]);

  const passwordStrength = useMemo(() => checkStrongPassword(password), [password]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (mode === 'login') {
      if (!identifier.trim()) {
        setError({ message: 'يرجى إدخال رقم الجوال البحريني أو اسم المستخدم.' });
        return;
      }
      if (!password) {
        setError({ message: 'يرجى إدخال كلمة المرور.' });
        return;
      }

      setSubmitting(true);
      try {
        await signInWithPhoneOrUsernamePassword(identifier, password);
      } catch (err) {
        setError(mapAuthErrorToArabic(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Registration validation
    if (fullName.trim().length < FIELD_LIMITS.FULL_NAME_MIN) {
      setError({ message: 'يرجى إدخال الاسم الكامل (حرفين على الأقل).' });
      return;
    }
    const normalizedPhone = normalizeBahrainPhone(identifier);
    if (!isValidBahrainPhone(normalizedPhone)) {
      setError({
        message: 'يرجى إدخال رقم جوال بحريني صحيح من 8 أرقام (مثال: 33123456 أو +97333123456).',
      });
      return;
    }
    if (!passwordStrength.isValid) {
      setError({ message: passwordStrength.errorMessage || 'كلمة المرور غير قوية بما يكفي.' });
      return;
    }
    if (password !== confirmPassword) {
      setError({ message: 'كلمتا المرور غير متطابقتين.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerWithPhonePassword({
        fullName: fullName.trim(),
        phone: normalizedPhone,
        password,
        confirmPassword,
      });
      if (!res.signedIn) {
        setInfoMessage(res.message);
        setMode('login');
        setIdentifier(res.phone);
        setPassword('');
        setConfirmPassword('');
      }
    } catch (err) {
      setError(mapAuthErrorToArabic(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setRecoveryResult(null);

    if (recoveryFullName.trim().length < FIELD_LIMITS.FULL_NAME_MIN) {
      setRecoveryError({ message: 'يرجى إدخال الاسم الكامل المسجل.' });
      return;
    }
    const normalized = normalizeBahrainPhone(recoveryPhone);
    if (!isValidBahrainPhone(normalized)) {
      setRecoveryError({
        message: 'يرجى إدخال رقم جوال بحريني صحيح (مثال: 33123456 أو +97333123456).',
      });
      return;
    }

    setRecoverySubmitting(true);
    try {
      const result = await submitPasswordRecoveryRequest({
        fullName: recoveryFullName.trim(),
        phone: normalized,
        identityNote: recoveryNote.trim(),
      });
      setRecoveryResult(result);
    } catch (err) {
      setRecoveryError(mapAuthErrorToArabic(err));
    } finally {
      setRecoverySubmitting(false);
    }
  };

  const handleCompletePasswordRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const check = checkStrongPassword(newRecoveryPassword);
    if (!check.isValid) {
      setError({ message: check.errorMessage || 'كلمة المرور غير قوية بما يكفي.' });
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

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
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
                setMode(mode === 'register' ? 'login' : 'register');
                setError(null);
                setInfoMessage(null);
              }}
              className="text-sm font-medium text-teal-800 hover:text-teal-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {mode === 'register' ? 'تسجيل الدخول' : 'تسجيل حساب جديد'}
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
                  التطبيق يعمل بقاعدة بيانات Supabase السحابية الدائمة بدون أي رسوم رسائل SMS.
                  لتفعيل تسجيل الدخول وتشغيل النظام:
                </p>
                <ol className="list-decimal pr-5 space-y-2 text-xs text-slate-700 leading-relaxed">
                  <li>
                    نفّذ محتوى الملف <span className="font-mono font-bold">supabase_setup.sql</span>{' '}
                    (أو <span className="font-mono font-bold">supabase_admin_setup_migration.sql</span>)
                    داخل <strong>Supabase SQL Editor</strong>.
                  </li>
                  <li>
                    أضف المتغيرات <span className="font-mono font-semibold">VITE_SUPABASE_URL</span>{' '}
                    و <span className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</span>{' '}
                    ومفاتيح الخادم (<span className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                    و <span className="font-mono font-semibold">ADMIN_BOOTSTRAP_SECRET</span>) في Vercel.
                  </li>
                  <li>
                    افتح صفحة التهيئة الأولية <span className="font-mono font-semibold">/admin-setup</span>{' '}
                    لإنشاء حساب مدير النظام الأول لمرة واحدة فقط.
                  </li>
                </ol>
              </div>
            ) : passwordRecoveryMode ? (
              <div className="space-y-5">
                <div>
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    تعيين كلمة مرور جديدة
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    أدخل كلمة مرور قوية جديدة لحسابك في صندوق العائلة.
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
            ) : mode === 'recovery' ? (
              <div className="space-y-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setRecoveryError(null);
                    setRecoveryResult(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer min-h-[36px]"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>العودة إلى تسجيل الدخول</span>
                </button>

                <div>
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    طلب استعادة كلمة المرور
                  </h1>
                  <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                    بدون رسائل SMS مدفوعة: أرسل طلب استعادة ليقوم مدير النظام بالتحقق من هويتك
                    وتزويدك بكلمة مرور مؤقتة آمنة.
                  </p>
                </div>

                {recoveryError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                    <span>{recoveryError.message}</span>
                  </div>
                )}

                {recoveryResult ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3 text-sm text-emerald-950">
                    <div className="flex items-center gap-2 font-bold text-emerald-800">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>تم تسجيل طلب الاستعادة بنجاح</span>
                    </div>
                    <p className="text-xs leading-relaxed text-emerald-900">
                      {recoveryResult.message}
                    </p>
                    <div className="bg-white border border-emerald-200 rounded-lg p-3 flex items-center justify-between gap-3">
                      <div>
                        <span className="block text-[11px] text-slate-500">
                          رمز التحقق المرجعي (قدّمه لمدير النظام)
                        </span>
                        <span
                          className="text-lg font-mono font-extrabold tracking-widest text-teal-900"
                          dir="ltr"
                        >
                          {recoveryResult.verificationCode}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(recoveryResult.verificationCode)}
                        className="h-9 px-3 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'تم النسخ' : 'نسخ'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-emerald-800">
                      الرقم المسجل بالطلب:{' '}
                      <span className="font-mono font-semibold" dir="ltr">
                        {recoveryResult.phone}
                      </span>
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleRecoverySubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="recovery-name"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        الاسم الكامل
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="recovery-name"
                          type="text"
                          required
                          maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                          value={recoveryFullName}
                          onChange={(e) => setRecoveryFullName(e.target.value)}
                          placeholder="الاسم كما هو معروف لدى العائلة"
                          className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-phone"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        رقم الجوال البحريني المسجل
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="recovery-phone"
                          type="tel"
                          inputMode="tel"
                          required
                          maxLength={20}
                          value={recoveryPhone}
                          onChange={(e) => setRecoveryPhone(e.target.value)}
                          placeholder="33123456 أو +97333123456"
                          dir="ltr"
                          className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                      </div>
                      {recoveryNormalizedPreview && (
                        <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                          <span>الصيغة الدولية المعتمدة:</span>
                          <span
                            className={`font-mono font-semibold ${
                              isValidBahrainPhone(recoveryNormalizedPreview)
                                ? 'text-teal-700'
                                : 'text-amber-700'
                            }`}
                            dir="ltr"
                          >
                            {recoveryNormalizedPreview}
                          </span>
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-note"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        ملاحظة للتحقق من الهوية (اختياري)
                      </label>
                      <textarea
                        id="recovery-note"
                        rows={2}
                        maxLength={240}
                        value={recoveryNote}
                        onChange={(e) => setRecoveryNote(e.target.value)}
                        placeholder="مثال: صلة القرابة أو وسيلة التواصل المفضلة مع المدير"
                        className="w-full p-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={recoverySubmitting}
                      className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                    >
                      {recoverySubmitting ? 'جارٍ إرسال الطلب...' : 'إرسال طلب الاستعادة للمدير'}
                    </button>
                  </form>
                )}

                {rememberedIdentifier && (
                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span>
                      آخر رقم مستخدم:{' '}
                      <strong className="font-mono text-slate-900" dir="ltr">
                        {rememberedIdentifier}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        clearRememberedUsername();
                        setRememberedIdentifier(null);
                      }}
                      className="text-slate-500 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>مسح</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {needsInitialAdminSetup && onOpenAdminSetup && (
                  <div className="mb-5 bg-teal-50 border border-teal-200 rounded-xl p-3.5 space-y-2">
                    <div className="text-xs font-bold text-teal-950 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                      <span>لم يتم تهيئة مدير النظام الأول بعد</span>
                    </div>
                    <p className="text-[11px] text-teal-900 leading-relaxed">
                      يمكنك إعداد حساب مدير النظام الأول مرة واحدة فقط عبر صفحة التهيئة المحمية.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenAdminSetup}
                      className="h-9 px-3 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      فتح صفحة إعداد مدير النظام (/admin-setup)
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setInfoMessage(null);
                    }}
                    className={`h-10 px-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    تسجيل الدخول
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                      setInfoMessage(null);
                    }}
                    className={`h-10 px-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    حساب جديد
                  </button>
                </div>

                <div className="mb-5">
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    {mode === 'login' ? 'الدخول برقم الجوال' : 'تسجيل حساب جديد'}
                  </h1>
                  <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                    {mode === 'login'
                      ? 'أدخل رقم الجوال البحريني (+973) وكلمة المرور للدخول إلى الصندوق.'
                      : 'سجّل باسمك الكامل ورقم جوالك البحريني. يتطلب الحساب موافقة مدير النظام قبل عرض السجلات.'}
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

                <form onSubmit={handleAuthSubmit} className="space-y-4">
                  {mode === 'register' && (
                    <div>
                      <label
                        htmlFor="auth-fullname"
                        className="block text-sm font-medium text-slate-700 mb-1.5"
                      >
                        الاسم الكامل
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-fullname"
                          type="text"
                          required
                          minLength={FIELD_LIMITS.FULL_NAME_MIN}
                          maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="مثال: أحمد محمد العلي"
                          className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-phone-or-user"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      {mode === 'register'
                        ? 'رقم الجوال البحريني'
                        : 'رقم الجوال البحريني (أو اسم المستخدم السابق)'}
                    </label>
                    <div className="relative flex items-center">
                      <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-phone-or-user"
                        type={mode === 'register' ? 'tel' : 'text'}
                        inputMode={mode === 'register' ? 'tel' : 'text'}
                        autoComplete={mode === 'register' ? 'tel-national' : 'username'}
                        required
                        maxLength={64}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={
                          mode === 'register' ? '33123456' : '33123456 أو +97333123456'
                        }
                        dir="ltr"
                        className="w-full h-11 pr-10 pl-16 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                      <span
                        dir="ltr"
                        className="absolute left-2.5 text-xs font-mono font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md pointer-events-none"
                      >
                        +973
                      </span>
                    </div>
                    {normalizedPreview && (
                      <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                        <span>سيتم تنسيق الرقم تلقائياً إلى:</span>
                        <span
                          className={`font-mono font-semibold ${
                            isValidBahrainPhone(normalizedPreview)
                              ? 'text-teal-700'
                              : 'text-amber-700'
                          }`}
                          dir="ltr"
                        >
                          {normalizedPreview}
                        </span>
                      </p>
                    )}
                    {mode === 'login' && rememberedIdentifier && !identifier && (
                      <button
                        type="button"
                        onClick={() => setIdentifier(rememberedIdentifier)}
                        className="mt-1.5 text-[11px] text-teal-800 hover:underline cursor-pointer"
                      >
                        استخدام آخر حساب:{' '}
                        <span className="font-mono font-semibold" dir="ltr">
                          {rememberedIdentifier}
                        </span>
                      </button>
                    )}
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
                        minLength={mode === 'register' ? FIELD_LIMITS.PASSWORD_MIN : 1}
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

                    {mode === 'register' && (
                      <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                        <span
                          className={
                            passwordStrength.hasMinLength ? 'text-emerald-700 font-medium' : 'text-slate-500'
                          }
                        >
                          {passwordStrength.hasMinLength ? '✓' : '•'} 8 أحرف على الأقل
                        </span>
                        <span
                          className={
                            passwordStrength.hasUpper ? 'text-emerald-700 font-medium' : 'text-slate-500'
                          }
                        >
                          {passwordStrength.hasUpper ? '✓' : '•'} حرف كبير (A-Z)
                        </span>
                        <span
                          className={
                            passwordStrength.hasLower ? 'text-emerald-700 font-medium' : 'text-slate-500'
                          }
                        >
                          {passwordStrength.hasLower ? '✓' : '•'} حرف صغير (a-z)
                        </span>
                        <span
                          className={
                            passwordStrength.hasDigit ? 'text-emerald-700 font-medium' : 'text-slate-500'
                          }
                        >
                          {passwordStrength.hasDigit ? '✓' : '•'} رقم واحد (0-9)
                        </span>
                      </div>
                    )}

                    {mode === 'login' && (
                      <div className="flex justify-end mt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMode('recovery');
                            setRecoveryError(null);
                            setRecoveryResult(null);
                            if (looksLikePhoneIdentifier(identifier)) {
                              setRecoveryPhone(identifier);
                            }
                          }}
                          className="text-xs font-medium text-teal-800 hover:text-teal-900 hover:underline underline-offset-4 py-2 cursor-pointer"
                        >
                          نسيت كلمة المرور؟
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

                  {mode === 'register' && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 leading-relaxed">
                      بعد التسجيل، يبقى حسابك بحالة <strong>بانتظار الموافقة</strong> حتى يعتمد
                      مدير النظام هويتك ويحدد صلاحيتك.
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-12 mt-1 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    {submitting
                      ? 'جارٍ المعالجة...'
                      : mode === 'login'
                        ? 'تسجيل الدخول'
                        : 'إرسال طلب التسجيل'}
                  </button>
                </form>
              </>
            )}
          </div>

          {/* Showcase / Product Summary Panel */}
          <div className="lg:col-span-7 flex flex-col justify-center space-y-8 py-2">
            <div className="space-y-4">
              <h2 className="text-3xl sm:text-4xl font-extrabold font-display text-slate-900 leading-tight">
                نظام سحابي آمن لإدارة صندوق العائلة بدون أي رسوم SMS
              </h2>
              <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                منصة متكاملة مبنية على Supabase وPostgreSQL لمتابعة اشتراكات أفراد العائلة
                بالدينار البحريني، مع تسجيل مجاني برقم الجوال البحريني (+973) وموافقة إدارية
                ومصادقة ثنائية عبر تطبيقات المصادقة.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <ShieldCheck className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">اعتماد إداري وحماية RLS</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  لا يمكن لأي حساب جديد الاطلاع على سجلات العائلة إلا بعد اعتماد مدير النظام مع
                  فرض الصلاحيات على مستوى قاعدة البيانات.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <KeyRound className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">مصادقة ثنائية مجانية (TOTP)</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  حماية اختيارية عبر تطبيقات المصادقة (Google / Apple / Microsoft Authenticator)
                  واستعادة كلمة مرور بإشراف المدير بدون تكلفة رسائل نصية.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <Users className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">تعدد المستخدمين والمزامنة</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  تحديث فوري للاشتراكات والدفعات والمرفقات بين جميع الأعضاء المعتمدين عبر الجوال
                  والكمبيوتر.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <div className="flex items-center gap-2 text-teal-700">
                  <FileText className="w-5 h-5" />
                  <MessageCircle className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">تقارير Excel وتذكيرات واتساب</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  كشوفات فردية وجماعية جاهزة للطباعة والمشاركة عبر واتساب وتصدير شامل إلى ملفات
                  Excel.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>صندوق العائلة · دخول مجاني برقم الجوال البحريني (+973)</span>
          <span>Supabase Auth · PostgreSQL RLS · TOTP MFA</span>
        </div>
      </footer>
    </div>
  );
};
