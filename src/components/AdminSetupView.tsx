import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Phone,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  BootstrapStatus,
  fetchBootstrapStatus,
  isSupabaseConfigured,
  submitBootstrapAdmin,
} from '../supabase';
import { FIELD_LIMITS, FIXED_CURRENCY_LABEL } from '../types';
import {
  checkStrongPassword,
  isValidBahrainPhone,
  normalizeBahrainPhone,
} from '../utils/format';

interface AdminSetupViewProps {
  onGoToLogin: () => void;
}

export const AdminSetupView: React.FC<AdminSetupViewProps> = ({ onGoToLogin }) => {
  const [statusLoading, setStatusLoading] = useState(true);
  const [status, setStatus] = useState<BootstrapStatus | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedInfo, setCompletedInfo] = useState<{
    fullName: string;
    phone: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setStatusLoading(true);
    void fetchBootstrapStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {
        if (active) {
          setStatus({
            serverReady: false,
            migrationReady: false,
            initialized: false,
            secretConfigured: false,
          });
        }
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const normalizedPhone = useMemo(
    () => (phone.trim() ? normalizeBahrainPhone(phone) : ''),
    [phone]
  );
  const phoneValid = useMemo(
    () => Boolean(normalizedPhone) && isValidBahrainPhone(normalizedPhone),
    [normalizedPhone]
  );
  const passwordStrength = useMemo(() => checkStrongPassword(password), [password]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < FIELD_LIMITS.FULL_NAME_MIN) {
      setError('يرجى إدخال الاسم الكامل لمدير النظام (حرفين على الأقل).');
      return;
    }
    if (!phoneValid) {
      setError('يرجى إدخال رقم جوال بحريني صحيح (8 أرقام، مثال: 33123456 أو +97333123456).');
      return;
    }
    if (!passwordStrength.isValid) {
      setError(passwordStrength.errorMessage || 'كلمة المرور لا تستوفي شروط القوة.');
      return;
    }
    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    if (!bootstrapSecret.trim()) {
      setError('يرجى إدخال مفتاح التهيئة السري (ADMIN_BOOTSTRAP_SECRET).');
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitBootstrapAdmin({
        fullName: trimmedName,
        phone: normalizedPhone,
        password,
        confirmPassword,
        bootstrapSecret,
      });
      setCompletedInfo({
        fullName: result.user.fullName || trimmedName,
        phone: result.user.phone || normalizedPhone,
        message: result.message,
      });
      setPassword('');
      setConfirmPassword('');
      setBootstrapSecret('');
      setStatus({
        serverReady: true,
        migrationReady: true,
        initialized: true,
        secretConfigured: true,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذّر إتمام تهيئة مدير النظام. تحقق من البيانات.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between" dir="rtl">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xl font-extrabold font-display text-teal-800 whitespace-nowrap">
              صندوق العائلة
            </span>
            <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
              إعداد مدير النظام الأول · {FIXED_CURRENCY_LABEL}
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToLogin}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-800 hover:text-teal-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة لتسجيل الدخول</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          {statusLoading ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-base font-bold font-display text-slate-900">
                جارٍ التحقق من حالة تهيئة النظام...
              </p>
              <p className="text-xs text-slate-500">
                يتم الفحص بشكل آمن من الخادم دون تعريض أي مفاتيح سرية.
              </p>
            </div>
          ) : completedInfo ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-xl font-extrabold font-display text-slate-900">
                    تم تفعيل مدير النظام الأول بنجاح
                  </h1>
                  <p className="text-sm text-slate-600 leading-relaxed">{completedInfo.message}</p>
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2 text-xs text-emerald-950">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-emerald-800">الاسم الكامل</span>
                  <span className="font-bold">{completedInfo.fullName}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-emerald-800">اسم المستخدم للدخول (رقم الجوال)</span>
                  <span className="font-mono font-bold" dir="ltr">
                    {completedInfo.phone}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-emerald-800">حالة نقطة التهيئة</span>
                  <span className="font-semibold text-emerald-800">مغلقة نهائياً بعد التهيئة</span>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 leading-relaxed">
                <strong>خطوة أمنية موصى بها:</strong> بعد التأكد من دخولك، يُفضّل حذف المتغير{' '}
                <code className="font-mono font-semibold">ADMIN_BOOTSTRAP_SECRET</code> من إعدادات
                بيئة Vercel، وتفعيل المصادقة الثنائية (TOTP) من إعدادات حسابك.
              </div>

              <button
                type="button"
                onClick={onGoToLogin}
                className="w-full h-12 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
              >
                الانتقال إلى صفحة تسجيل الدخول
              </button>
            </div>
          ) : status?.initialized ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-xl font-extrabold font-display text-slate-900">
                    تم تهيئة مدير النظام مسبقاً
                  </h1>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    لأسباب أمنية، تعمل صفحة التهيئة الأولية مرة واحدة فقط، وقد تم إغلاق نقطة
                    التهيئة بشكل دائم بعد إنشاء حساب مدير النظام.
                  </p>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                لإضافة مديرين إضافيين أو إدارة المستخدمين، يرجى تسجيل الدخول بحساب مدير النظام
                والانتقال إلى تبويب <strong>الإدارة والسجل</strong>.
              </div>

              <button
                type="button"
                onClick={onGoToLogin}
                className="w-full h-12 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
              >
                الانتقال إلى تسجيل الدخول
              </button>
            </div>
          ) : !isSupabaseConfigured || !status?.serverReady || !status?.migrationReady || !status?.secretConfigured ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h1 className="text-xl font-extrabold font-display text-slate-900">
                    {status?.serverReady && !status?.migrationReady
                      ? 'يلزم تنفيذ سكربت تهيئة قاعدة البيانات أولاً'
                      : 'إعدادات الخادم غير مكتملة بعد'}
                  </h1>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    لتشغيل صفحة إعداد مدير النظام الأول (<code className="font-mono">/admin-setup</code>)
                    بأمان وبقفل ذري في قاعدة البيانات، استكمل الخطوات التالية:
                  </p>
                </div>
              </div>

              <ol className="list-decimal pr-5 space-y-2 text-xs text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-4">
                <li>
                  نفّذ ملف <code className="font-mono font-semibold">supabase_admin_setup_migration.sql</code>{' '}
                  (أو <code className="font-mono font-semibold">supabase_setup.sql</code> للتثبيت الجديد)
                  في <strong>Supabase SQL Editor</strong> لإنشاء جدول القفل الذري{' '}
                  <code className="font-mono">system_bootstrap_state</code>.
                </li>
                <li>
                  أضف متغيرات المتصفح: <code className="font-mono font-semibold">VITE_SUPABASE_URL</code>{' '}
                  و <code className="font-mono font-semibold">VITE_SUPABASE_ANON_KEY</code>.
                </li>
                <li>
                  أضف متغيرات الخادم السرية (بدون بادئة <code className="font-mono">VITE_</code>):{' '}
                  <code className="font-mono font-semibold">SUPABASE_URL</code> و{' '}
                  <code className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</code> و{' '}
                  <code className="font-mono font-semibold">ADMIN_BOOTSTRAP_SECRET</code> (16 حرفاً على الأقل).
                </li>
                <li>أعد نشر التطبيق على Vercel ثم حدّث هذه الصفحة لإتمام إنشاء حساب المدير الأول.</li>
              </ol>

              <button
                type="button"
                onClick={onGoToLogin}
                className="w-full h-11 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-xl transition-colors cursor-pointer"
              >
                العودة لصفحة تسجيل الدخول
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-3 py-1 rounded-lg">
                  <ShieldCheck className="w-4 h-4" />
                  <span>تهيئة لمرة واحدة فقط · محمية من جهة الخادم</span>
                </div>
                <h1 className="text-2xl font-extrabold font-display text-slate-900">
                  إنشاء حساب مدير النظام الأول
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  أدخل بيانات المدير الأول ومفتاح التهيئة السري{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                    ADMIN_BOOTSTRAP_SECRET
                  </code>
                  . سيُستخدم رقم الجوال البحريني (<span dir="ltr" className="font-mono">+973</span>)
                  كاسم مستخدم ظاهر لتسجيل الدخول، وتُغلق هذه الصفحة نهائياً بعد التنفيذ.
                </p>
              </div>

              {error && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="setup-fullname"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    الاسم الكامل لمدير النظام
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-fullname"
                      type="text"
                      required
                      minLength={FIELD_LIMITS.FULL_NAME_MIN}
                      maxLength={FIELD_LIMITS.FULL_NAME_MAX}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="مثال: عبدالله محمد آل أحمد"
                      className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-phone"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    رقم الجوال البحريني (اسم المستخدم لتسجيل الدخول)
                  </label>
                  <div className="relative flex items-center">
                    <Phone className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-phone"
                      type="tel"
                      inputMode="tel"
                      required
                      maxLength={20}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="33123456"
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
                  {normalizedPhone && (
                    <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                      <span>سيُعتمد كاسم مستخدم بالصيغة الدولية:</span>
                      <span
                        dir="ltr"
                        className={`font-mono font-semibold ${
                          phoneValid ? 'text-teal-700' : 'text-amber-700'
                        }`}
                      >
                        {normalizedPhone}
                      </span>
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="setup-password"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    كلمة المرور القوية
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={FIELD_LIMITS.PASSWORD_MIN}
                      maxLength={FIELD_LIMITS.PASSWORD_MAX}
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
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        passwordStrength.hasMinLength ? 'text-emerald-700 font-medium' : 'text-slate-400'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>{FIELD_LIMITS.PASSWORD_MIN} أحرف على الأقل</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        passwordStrength.hasUpper ? 'text-emerald-700 font-medium' : 'text-slate-400'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>حرف إنجليزي كبير (A-Z)</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        passwordStrength.hasLower ? 'text-emerald-700 font-medium' : 'text-slate-400'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>حرف إنجليزي صغير (a-z)</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        passwordStrength.hasDigit ? 'text-emerald-700 font-medium' : 'text-slate-400'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>رقم واحد على الأقل (0-9)</span>
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-confirm-password"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    تأكيد كلمة المرور
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={FIELD_LIMITS.PASSWORD_MIN}
                      maxLength={FIELD_LIMITS.PASSWORD_MAX}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      dir="ltr"
                      className="w-full h-11 pr-10 pl-3.5 rounded-lg border border-slate-300 text-sm text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-bootstrap-secret"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    مفتاح التهيئة السري (ADMIN_BOOTSTRAP_SECRET)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-bootstrap-secret"
                      type={showSecret ? 'text' : 'password'}
                      autoComplete="off"
                      required
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      placeholder="المفتاح المضبوط في متغيرات بيئة الخادم"
                      dir="ltr"
                      className="w-full h-11 pr-10 pl-11 rounded-lg border border-slate-300 text-sm font-mono text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={showSecret ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                      className="absolute left-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    يُتحقق منه حصرياً على الخادم عبر مقارنة زمنية ثابتة، ولا يُخزّن في المتصفح.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  {submitting ? 'جارٍ تهيئة مدير النظام...' : 'إنشاء وتفعيل مدير النظام الأول'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-6 py-4 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>صندوق العائلة · تهيئة مدير النظام الأول</span>
          <span>مسار لمرة واحدة (/admin-setup) · محمي بقفل ذري في PostgreSQL</span>
        </div>
      </footer>
    </div>
  );
};
