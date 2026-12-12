import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  FamilyMember,
  FIELD_LIMITS,
  MonthlyPayment,
  PaymentReceiptSubmission,
  RamadanMemberSetting,
  RamadanPayment,
  ReceiptFundType,
  UserFund,
} from '../types';
import {
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getTodayIsoDate,
  RAMADAN_FUND_NAME,
  resolveMemberMonthEntry,
  resolveMemberRamadanEntry,
} from '../utils/format';

interface ReceiptUploadModalProps {
  open: boolean;
  fund: UserFund;
  member: FamilyMember | null;
  initialFundType: ReceiptFundType;
  initialMonthKey: string;
  payments: MonthlyPayment[];
  ramadanPayments: RamadanPayment[];
  ramadanSettings: RamadanMemberSetting[];
  memberSubmissions: PaymentReceiptSubmission[];
  onClose: () => void;
  onSubmitReceipt: (params: {
    file: File;
    fundType: ReceiptFundType;
    monthKey: string;
    claimedAmount: number;
    paidDate: string;
    note: string;
    memberId: string;
  }) => Promise<void>;
  onGetSignedUrl: (submissionId: string) => Promise<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>;
}

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const ReceiptUploadModal: React.FC<ReceiptUploadModalProps> = ({
  open,
  fund,
  member,
  initialFundType,
  initialMonthKey,
  payments,
  ramadanPayments,
  ramadanSettings,
  memberSubmissions,
  onClose,
  onSubmitReceipt,
  onGetSignedUrl,
}) => {
  const [fundType, setFundType] = useState<ReceiptFundType>(initialFundType);
  const [monthKey, setMonthKey] = useState<string>(initialMonthKey);
  const [claimedAmount, setClaimedAmount] = useState<string>('');
  const [paidDate, setPaidDate] = useState<string>(getTodayIsoDate());
  const [note, setNote] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingUrlId, setLoadingUrlId] = useState<string | null>(null);
  const [openedUrls, setOpenedUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setFundType(initialFundType);
    setMonthKey(initialMonthKey);
    setPaidDate(getTodayIsoDate());
    setNote('');
    setSelectedFile(null);
    setError(null);
  }, [open, initialFundType, initialMonthKey]);

  useEffect(() => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) {
      setLocalPreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(selectedFile);
    setLocalPreviewUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [selectedFile]);

  const monthSummary = useMemo(() => {
    if (!member) return { expectedAmount: 0, paidAmount: 0, remainingAmount: 0 };
    if (fundType === 'monthly') {
      const existing = payments.find(
        (p) => p.memberId === member.id && p.monthKey === monthKey
      );
      const entry = resolveMemberMonthEntry(member, monthKey, existing);
      return {
        expectedAmount: entry.expectedAmount,
        paidAmount: entry.paidAmount,
        remainingAmount: entry.remainingAmount,
      };
    }
    const setting = ramadanSettings.find((s) => s.memberId === member.id);
    const existingRam = ramadanPayments.find(
      (p) => p.memberId === member.id && p.monthKey === monthKey
    );
    const entry = resolveMemberRamadanEntry(member, monthKey, setting, existingRam);
    return {
      expectedAmount: entry.expectedAmount,
      paidAmount: entry.paidAmount,
      remainingAmount: entry.remainingAmount,
    };
  }, [member, fundType, monthKey, payments, ramadanPayments, ramadanSettings]);

  // Auto-suggest remaining (or expected) amount whenever fundType or monthKey changes
  useEffect(() => {
    if (!open || !member) return;
    const suggested =
      monthSummary.remainingAmount > 0
        ? monthSummary.remainingAmount
        : monthSummary.expectedAmount > 0
          ? monthSummary.expectedAmount
          : 10;
    setClaimedAmount(String(suggested));
  }, [open, member, fundType, monthKey, monthSummary.remainingAmount, monthSummary.expectedAmount]);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('نوع الملف غير مدعوم. يُسمح فقط بصور (JPG، PNG، WEBP) أو ملف PDF.');
      e.target.value = '';
      return;
    }
    if (file.size <= 0 || file.size > FIELD_LIMITS.MAX_ATTACHMENT_BYTES) {
      setError('حجم الملف يجب ألا يتجاوز 10 ميجابايت.');
      e.target.value = '';
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!member) {
      setError('حسابك غير مربوط بسجلك العائلي بعد. يرجى التواصل مع مدير النظام.');
      return;
    }
    if (!selectedFile) {
      setError('يرجى اختيار ملف رصيد الدفع (صورة أو PDF) قبل الإرسال.');
      return;
    }
    const amt = Number(claimedAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > FIELD_LIMITS.AMOUNT_MAX) {
      setError('يرجى إدخال مبلغ دفع صالح أكبر من صفر.');
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
      setError('يرجى اختيار شهر صالح.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitReceipt({
        file: selectedFile,
        fundType,
        monthKey,
        claimedAmount: Math.round(amt * 1000) / 1000,
        paidDate: paidDate || getTodayIsoDate(),
        note: note.trim().slice(0, FIELD_LIMITS.NOTE_MAX),
        memberId: member.id,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر رفع رصيد الدفع. حاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrepareOpenUrl = async (submissionId: string) => {
    setLoadingUrlId(submissionId);
    try {
      const res = await onGetSignedUrl(submissionId);
      if (isSafeHttpUrl(res.signedUrl)) {
        setOpenedUrls((prev) => ({ ...prev, [submissionId]: res.signedUrl }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر فتح ملف الرصيد.');
    } finally {
      setLoadingUrlId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-upload-title"
    >
      <div className="bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <h2
              id="receipt-upload-title"
              className="text-base sm:text-lg font-bold font-display text-slate-900"
            >
              رفع رصيد الدفع للمشرف
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {member
                ? `المشترك: ${member.name} — صورة تحويل بنكي أو ملف PDF`
                : 'إرفاق إيصال التحويل لاعتماده من مشرف الصندوق'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {!member ? (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl p-4 leading-relaxed">
              حسابك غير مربوط بعد بسجلك في قائمة المشتركين. يرجى التواصل مع مدير النظام لربط حسابك
              حتى تتمكن من رفع أرصدة الدفع.
            </div>
          ) : (
            <>
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl p-3">
                  {error}
                </div>
              )}

              {/* Fund Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  الصندوق المراد السداد له
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFundType('monthly')}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      fundType === 'monthly'
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {fund.fundName}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFundType('ramadan')}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      fundType === 'ramadan'
                        ? 'bg-amber-600 border-amber-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {RAMADAN_FUND_NAME}
                  </button>
                </div>
              </div>

              {/* Month & Claimed Amount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">شهر الاشتراك</label>
                  <input
                    type="month"
                    value={monthKey}
                    onChange={(e) => {
                      if (e.target.value) setMonthKey(e.target.value);
                    }}
                    dir="ltr"
                    required
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-700"
                  />
                  <p className="text-[11px] text-slate-500">
                    {formatMonthArabic(monthKey)} · المقرر:{' '}
                    <span className="font-mono font-semibold text-slate-700" dir="ltr">
                      {formatAmount(monthSummary.expectedAmount, fund.currency)}
                    </span>
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    المبلغ المدفوع في الرصيد ({fund.currency})
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    max={FIELD_LIMITS.AMOUNT_MAX}
                    value={claimedAmount}
                    onChange={(e) => setClaimedAmount(e.target.value)}
                    dir="ltr"
                    required
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-teal-700"
                  />
                  {monthSummary.paidAmount > 0 && (
                    <p className="text-[11px] text-emerald-700">
                      مسدد مسبقاً لهذا الشهر:{' '}
                      <span className="font-mono" dir="ltr">
                        {formatAmount(monthSummary.paidAmount, fund.currency)}
                      </span>
                    </p>
                  )}
                </div>
              </div>

              {/* Date & Note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">تاريخ التحويل / الدفع</label>
                  <input
                    type="date"
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    dir="ltr"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-700"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    ملاحظة للمشرف (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.NOTE_MAX}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="مثال: تحويل بنفست / فوري"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              {/* File Picker (Image or PDF) */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  ملف رصيد الدفع (صورة أو PDF — بحد أقصى 10 ميجابايت)
                </label>

                <label className="block border-2 border-dashed border-slate-300 hover:border-teal-600 rounded-xl p-4 text-center bg-slate-50/70 hover:bg-teal-50/30 transition-colors cursor-pointer">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {selectedFile ? (
                    <div className="space-y-2.5">
                      {localPreviewUrl ? (
                        <img
                          src={localPreviewUrl}
                          alt="معاينة صورة الرصيد"
                          className="max-h-44 mx-auto rounded-lg border border-slate-200 object-contain bg-white"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 text-red-700 mx-auto flex items-center justify-center">
                          <FileText className="w-6 h-6" />
                        </div>
                      )}
                      <div className="text-xs font-semibold text-slate-900 break-all">
                        {selectedFile.name}
                      </div>
                      <div className="text-[11px] text-teal-700 font-medium">
                        {(selectedFile.size / 1024).toFixed(0)} كيلوبايت · اضغط لاختيار ملف آخر
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5 py-2">
                      <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 mx-auto flex items-center justify-center">
                        <Upload className="w-5 h-5" />
                      </div>
                      <p className="text-xs font-semibold text-slate-800">
                        اضغط لاختيار صورة الرصيد أو ملف PDF
                      </p>
                      <p className="text-[11px] text-slate-500">
                        يدعم الصور (JPG، PNG، WEBP) وملفات PDF
                      </p>
                    </div>
                  )}
                </label>
              </div>

              {/* Recent Submissions by this Subscriber */}
              {memberSubmissions.length > 0 && (
                <div className="pt-2 space-y-2">
                  <h3 className="text-xs font-bold text-slate-700">
                    أرصدة الدفع المرفوعة مسبقاً ({memberSubmissions.length})
                  </h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-48 overflow-y-auto">
                    {memberSubmissions.slice(0, 8).map((sub) => {
                      const readyUrl = openedUrls[sub.id];
                      return (
                        <div
                          key={sub.id}
                          className="px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 bg-white"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {formatMonthArabic(sub.monthKey)}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                ({sub.fundType === 'ramadan' ? 'رمضان' : 'الشهري'})
                              </span>
                              <span className="font-mono font-semibold text-slate-800" dir="ltr">
                                {formatAmount(sub.claimedAmount, fund.currency)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {sub.status === 'pending' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                                  <Clock className="w-3 h-3" />
                                  <span>بانتظار موافقة المشرف</span>
                                </span>
                              )}
                              {sub.status === 'approved' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>
                                    معتمد
                                    {sub.reviewedByName ? ` (${sub.reviewedByName})` : ''}
                                  </span>
                                </span>
                              )}
                              {sub.status === 'rejected' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                                  <XCircle className="w-3 h-3" />
                                  <span>مرفوض</span>
                                </span>
                              )}
                              {sub.paidDate && (
                                <span className="text-[11px] text-slate-400">
                                  {formatShortDateArabic(sub.paidDate)}
                                </span>
                              )}
                            </div>
                            {sub.reviewNote && (
                              <p className="text-[11px] text-slate-600">
                                ملاحظة المشرف: {sub.reviewNote}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0">
                            {readyUrl ? (
                              <a
                                href={readyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-2.5 bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>فتح الملف</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                disabled={loadingUrlId === sub.id}
                                onClick={() => void handlePrepareOpenUrl(sub.id)}
                                className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                {sub.mimeType.startsWith('image/') ? (
                                  <ImageIcon className="w-3 h-3" />
                                ) : (
                                  <FileText className="w-3 h-3" />
                                )}
                                <span>
                                  {loadingUrlId === sub.id ? 'جارٍ...' : 'معاينة'}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              إلغاء
            </button>
            {member && (
              <button
                type="submit"
                disabled={submitting || !selectedFile}
                className="h-11 px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{submitting ? 'جارٍ رفع الرصيد...' : 'إرسال الرصيد للمشرف'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
