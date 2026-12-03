import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Mail,
  MessageCircle,
  Smartphone,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import {
  AuthActionError,
  clearRememberedUsername,
  firebaseProjectId,
  getRememberedUsername,
  mapAuthErrorToArabic,
  normalizeUsernameInput,
  registerWithUsernamePassword,
  requestPasswordResetByEmail,
  signInWithUsernamePassword,
} from '../firebase';
import { FIELD_LIMITS, FIELD_PATTERNS, FIXED_CURRENCY_LABEL } from '../types';

type AuthMode = 'login' | 'register' | 'recovery';
type RecoveryTab = 'password' | 'username';

export const LoginView: React.FC = () => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [recoveryTab, setRecoveryTab] = useState<RecoveryTab>('password');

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

  const handleSubmit = async (e: React.FormEvent) => {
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
      setError(mapAuthErrorToArabic(err));
    } finally {
      setSubmitting(false);
    }
  };

  const openRecovery = (initialTab: RecoveryTab = 'password') => {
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
      setRecoveryError(mapAuthErrorToArabic(err));
    } finally {
      setRecoverySending(false);
    }
  };

  const handleUseRememberedUsername = () => {
    if (!rememberedUsername) return;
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
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
              setRecoveryError(null);
            }}
            className="text-sm font-medium text-teal-800 hover:text-teal-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {mode === 'login' ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-stretch">
          {/* Auth / Recovery Card */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-center">
            {mode === 'recovery' ? (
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

                {/* Recovery Sub-Tabs */}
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
                        بما أن اسم المستخدم القصير لا يرتبط بصندوق بريد حقيقي، يمكن لصاحب المشروع
                        إعادة تعيين كلمة المرور أو حذف الحساب وإعادة إنشائه من قائمة المستخدمين في
                        لوحة تحكم Firebase:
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
                          آخر اسم مستخدم تم الدخول به على هذا الجهاز:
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
                            استخدام هذا الاسم للدخول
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
                        بريدك الإلكتروني الشخصي، يمكنك الدخول بكتابته مباشرة في حقل اسم المستخدم.
                      </div>
                    )}

                    <div className="space-y-2 text-xs text-slate-600 leading-relaxed pt-1">
                      <p className="font-semibold text-slate-800">
                        استرجاع اسم المستخدم من لوحة تحكم Firebase
                      </p>
                      <p>
                        حفاظاً على خصوصية الحسابات لا يتم عرض قائمة المستخدمين داخل البرنامج. يمكن
                        للمشرف معرفة جميع أسماء المستخدمين المسجلة مباشرة من صفحة المستخدمين في
                        Firebase (تظهر الأسماء القصيرة بصيغة{' '}
                        <span className="font-mono text-slate-800" dir="ltr">
                          username@familyfund.local
                        </span>
                        ):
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
              <>
                <div className="mb-6">
                  <h1 className="text-2xl font-extrabold font-display text-slate-900">
                    {mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب جديد'}
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    {mode === 'login'
                      ? 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور للوصول إلى صندوق العائلة.'
                      : 'أنشئ حساباً جديداً لحفظ اشتراكات العائلة ومزامنتها بين هاتفك والكمبيوتر.'}
                  </p>
                </div>

                {/* Mode Segmented Control */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className={`h-10 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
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
                    }}
                    className={`h-10 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    حساب جديد
                  </button>
                </div>

                {error && (
                  <div className="mb-5 bg-red-50 border border-red-200 rounded-xl p-4 space-y-2.5 text-sm text-red-800">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                      <span>{error.message}</span>
                    </div>
                    {error.needsConsoleEnable && (
                      <div className="pt-2 border-t border-red-200/80 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                        <p className="font-semibold text-slate-900">
                          لتفعيل الدخول باسم المستخدم وكلمة المرور (مرة واحدة فقط):
                        </p>
                        <ol className="list-decimal pr-4 space-y-1">
                          <li>افتح صفحة مزودي تسجيل الدخول في وحدة تحكم Firebase.</li>
                          <li>
                            اضغط على <strong>Add new provider</strong> ثم اختر{' '}
                            <strong>Email/Password</strong>.
                          </li>
                          <li>
                            فعّل خيار <strong>Enable</strong> واضغط <strong>Save</strong>، ثم أعد
                            المحاولة هنا.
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
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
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
                        ? 'يُفضّل إدخال بريدك الإلكتروني الحقيقي لتتمكن من استعادة كلمة المرور تلقائياً عند نسيانها.'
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
                سجّل دخولك بنفس اسم المستخدم وكلمة المرور من هاتفك أو جهاز الكمبيوتر لتبقى جميع
                الدفعات والتقارير محدثة ومحفوظة بخصوصية تامة.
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
