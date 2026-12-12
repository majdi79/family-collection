import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  X,
  XCircle,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  MonthlyPayment,
  PaymentReceiptSubmission,
  RamadanPayment,
  ReceiptApprovalStatus,
  ReceiptFundType,
  UserFund,
} from '../types';
import {
  formatAmount,
  formatMonthArabic,
  formatShortDateArabic,
  getTodayIsoDate,
  RAMADAN_FUND_NAME,
} from '../utils/format';

interface ReceiptReviewModalProps {
  open: boolean;
  fund: UserFund;
  submissions: PaymentReceiptSubmission[];
  payments: MonthlyPayment[];
  ramadanPayments: RamadanPayment[];
  canApproveMonthly: boolean;
  canApproveRamadan: boolean;
  initialFilterFund?: 'all' | ReceiptFundType;
  initialSelectedSubmissionId?: string | null;
  onClose: () => void;
  onGetSignedUrl: (submissionId: string) => Promise<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>;
  onReviewReceipt: (params: {
    submissionId: string;
    decision: 'approved' | 'rejected';
    approvedAmount?: number;
    addToExisting?: boolean;
    paidDate?: string;
    reviewNote?: string;
  }) => Promise<void>;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const ReceiptReviewModal: React.FC<ReceiptReviewModalProps> = ({
  open,
  fund,
  submissions,
  payments,
  ramadanPayments,
  canApproveMonthly,
  canApproveRamadan,
  initialFilterFund = 'all',
  initialSelectedSubmissionId = null,
  onClose,
  onGetSignedUrl,
  onReviewReceipt,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | ReceiptApprovalStatus>('pending');
  const [fundFilter, setFundFilter] = useState<'all' | ReceiptFundType>(initialFilterFund);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedSubmissionId);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [approvedAmount, setApprovedAmount] = useState<string>('');
  const [addToExisting, setAddToExisting] = useState<boolean>(false);
  const [paidDate, setPaidDate] = useState<string>(getTodayIsoDate());
  const [reviewNote, setReviewNote] = useState<string>('');
  const [savingDecision, setSavingDecision] = useState<'approved' | 'rejected' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFundFilter(initialFilterFund);
    setActionError(null);
    if (initialSelectedSubmissionId) {
      const target = submissions.find((s) => s.id === initialSelectedSubmissionId);
      if (target) {
        setStatusFilter(target.status === 'pending' ? 'pending' : 'all');
      }
      setSelectedId(initialSelectedSubmissionId);
    } else {
      const hasPending = submissions.some(
        (s) =>
          s.status === 'pending' &&
          (initialFilterFund === 'all' || s.fundType === initialFilterFund)
      );
      setStatusFilter(hasPending ? 'pending' : 'all');
      setSelectedId(null);
    }
  }, [open, initialFilterFund, initialSelectedSubmissionId]);

  const filteredSubmissions = useMemo(() => {
    return submissions.filter((sub) => {
      if (fundFilter !== 'all' && sub.fundType !== fundFilter) return false;
      if (statusFilter !== 'all' && sub.status !== statusFilter) return false;
      return true;
    });
  }, [submissions, fundFilter, statusFilter]);

  const counts = useMemo(() => {
    const base = submissions.filter((s) => fundFilter === 'all' || s.fundType === fundFilter);
    return {
      all: base.length,
      pending: base.filter((s) => s.status === 'pending').length,
      approved: base.filter((s) => s.status === 'approved').length,
      rejected: base.filter((s) => s.status === 'rejected').length,
    };
  }, [submissions, fundFilter]);

  const activeSubmission = useMemo(() => {
    if (selectedId) {
      const exact = filteredSubmissions.find((s) => s.id === selectedId);
      if (exact) return exact;
    }
    return filteredSubmissions[0] || null;
  }, [filteredSubmissions, selectedId]);

  const existingPaidForActive = useMemo(() => {
    if (!activeSubmission) return 0;
    if (activeSubmission.fundType === 'monthly') {
      const p = payments.find(
        (item) =>
          item.memberId === activeSubmission.memberId &&
          item.monthKey === activeSubmission.monthKey
      );
      return p ? p.paidAmount : 0;
    }
    const rp = ramadanPayments.find(
      (item) =>
        item.memberId === activeSubmission.memberId &&
        item.monthKey === activeSubmission.monthKey
    );
    return rp ? rp.paidAmount : 0;
  }, [activeSubmission, payments, ramadanPayments]);

  // Sync review inputs & fetch signed preview URL when activeSubmission changes
  useEffect(() => {
    if (!open || !activeSubmission) return;
    setApprovedAmount(
      String(activeSubmission.approvedAmount ?? activeSubmission.claimedAmount)
    );
    setPaidDate(activeSubmission.paidDate || getTodayIsoDate());
    setReviewNote(activeSubmission.reviewNote || '');
    setAddToExisting(false);
    setActionError(null);
    setPreviewError(null);

    if (signedUrls[activeSubmission.id]) return;

    let cancelled = false;
    setLoadingPreview(true);
    void onGetSignedUrl(activeSubmission.id)
      .then((res) => {
        if (cancelled) return;
        if (isSafeHttpUrl(res.signedUrl)) {
          setSignedUrls((prev) => ({ ...prev, [activeSubmission.id]: res.signedUrl }));
        } else {
          setPreviewError('رابط معاينة الرصيد غير صالح.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewError(err instanceof Error ? err.message : 'تعذّر تحميل معاينة الرصيد.');
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeSubmission?.id]);

  if (!open) return null;

  const canApproveActive = activeSubmission
    ? activeSubmission.fundType === 'ramadan'
      ? canApproveRamadan
      : canApproveMonthly
    : false;

  const activePreviewUrl = activeSubmission ? signedUrls[activeSubmission.id] : undefined;

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!activeSubmission || !canApproveActive) return;
    setActionError(null);

    let amtNum: number | undefined;
    if (decision === 'approved') {
      amtNum = Number(approvedAmount);
      if (!Number.isFinite(amtNum) || amtNum <= 0 || amtNum > FIELD_LIMITS.AMOUNT_MAX) {
        setActionError('يرجى إدخال مبلغ معتمد صالح أكبر من صفر.');
        return;
      }
    }

    setSavingDecision(decision);
    try {
      await onReviewReceipt({
        submissionId: activeSubmission.id,
        decision,
        approvedAmount: decision === 'approved' ? amtNum : undefined,
        addToExisting: decision === 'approved' ? addToExisting : false,
        paidDate: paidDate || getTodayIsoDate(),
        reviewNote: reviewNote.trim().slice(0, FIELD_LIMITS.NOTE_MAX),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذّر حفظ قرار المراجعة.');
    } finally {
      setSavingDecision(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-review-title"
    >
      <div className="bg-white w-full sm:max-w-4xl sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <h2
              id="receipt-review-title"
              className="text-base sm:text-lg font-bold font-display text-slate-900"
            >
              مراجعة واعتماد أرصدة الدفع المرفوعة
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              اطّلع على صورة أو ملف PDF للرصيد واعتمد الدفعة لتُسجّل تلقائياً للمشترك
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

        {/* Filter Bar */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-white">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'pending', label: `بانتظار الموافقة (${counts.pending})` },
                { id: 'approved', label: `المعتمدة (${counts.approved})` },
                { id: 'rejected', label: `المرفوضة (${counts.rejected})` },
                { id: 'all', label: `الكل (${counts.all})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: 'كل الصناديق' },
                { id: 'monthly', label: 'الجمع الشهري' },
                { id: 'ramadan', label: 'شهر رمضان' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFundFilter(f.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  fundFilter === f.id
                    ? 'bg-white text-teal-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200">
          {/* Left/Right List of Submissions */}
          <div className="lg:col-span-5 max-h-60 lg:max-h-none overflow-y-auto divide-y divide-slate-100 bg-slate-50/40">
            {filteredSubmissions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                لا توجد أرصدة دفع مطابقة للتصفية المحددة.
              </div>
            ) : (
              filteredSubmissions.map((sub) => {
                const isSelected = activeSubmission?.id === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSelectedId(sub.id)}
                    className={`w-full text-right px-4 py-3.5 transition-colors cursor-pointer flex items-start justify-between gap-2.5 ${
                      isSelected
                        ? 'bg-teal-50/80 border-r-4 border-teal-700'
                        : 'hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-slate-900">{sub.memberName}</span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                            sub.fundType === 'ramadan'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-teal-50 text-teal-800 border-teal-200'
                          }`}
                        >
                          {sub.fundType === 'ramadan' ? 'شهر رمضان' : 'الجمع الشهري'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600">
                        {formatMonthArabic(sub.monthKey)}
                        {sub.paidDate ? ` · ${formatShortDateArabic(sub.paidDate)}` : ''}
                      </div>
                      <div>
                        {sub.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded">
                            <Clock className="w-3 h-3" />
                            <span>بانتظار الموافقة</span>
                          </span>
                        )}
                        {sub.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>معتمد</span>
                          </span>
                        )}
                        {sub.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800 bg-red-100/70 px-2 py-0.5 rounded">
                            <XCircle className="w-3 h-3" />
                            <span>مرفوض</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-left shrink-0" dir="ltr">
                      <div className="text-sm font-mono font-bold text-slate-900">
                        {formatAmount(sub.claimedAmount, fund.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center justify-end gap-1 mt-0.5">
                        {sub.mimeType.startsWith('image/') ? (
                          <ImageIcon className="w-3 h-3" />
                        ) : (
                          <FileText className="w-3 h-3" />
                        )}
                        <span>{sub.mimeType === 'application/pdf' ? 'PDF' : 'صورة'}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Detail & Preview Pane */}
          <div className="lg:col-span-7 p-5 space-y-4 bg-white">
            {!activeSubmission ? (
              <div className="py-16 text-center text-sm text-slate-500">
                اختر رصيد دفع من القائمة لعرض الملف ومراجعته.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">
                        {activeSubmission.memberName}
                      </h3>
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${
                          activeSubmission.fundType === 'ramadan'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-teal-50 text-teal-800 border-teal-200'
                        }`}
                      >
                        {activeSubmission.fundType === 'ramadan'
                          ? RAMADAN_FUND_NAME
                          : fund.fundName}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      شهر الاشتراك: <strong>{formatMonthArabic(activeSubmission.monthKey)}</strong> ·
                      المبلغ المرفوع بالرصيد:{' '}
                      <strong className="font-mono text-teal-800" dir="ltr">
                        {formatAmount(activeSubmission.claimedAmount, fund.currency)}
                      </strong>
                    </p>
                    {activeSubmission.note && (
                      <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                        ملاحظة المشترك: {activeSubmission.note}
                      </p>
                    )}
                  </div>

                  {activePreviewUrl && (
                    <a
                      href={activePreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>فتح الملف كاملاً</span>
                    </a>
                  )}
                </div>

                {/* Inline Image / PDF Preview */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-center min-h-[220px]">
                  {loadingPreview ? (
                    <p className="text-xs text-slate-500">جارٍ تحميل ملف الرصيد للمعاينة...</p>
                  ) : previewError ? (
                    <p className="text-xs text-red-700">{previewError}</p>
                  ) : activePreviewUrl ? (
                    activeSubmission.mimeType.startsWith('image/') ? (
                      <img
                        src={activePreviewUrl}
                        alt={`رصيد دفع ${activeSubmission.memberName}`}
                        className="max-h-72 w-auto rounded-lg object-contain border border-slate-200 bg-white"
                      />
                    ) : (
                      <div className="w-full space-y-2">
                        <iframe
                          src={activePreviewUrl}
                          title={`ملف PDF رصيد ${activeSubmission.memberName}`}
                          className="w-full h-72 rounded-lg border border-slate-200 bg-white"
                        />
                        <p className="text-[11px] text-slate-500 text-center">
                          ملف PDF: {activeSubmission.fileName} — يمكنك أيضاً الضغط على «فتح الملف كاملاً» أعلاه.
                        </p>
                      </div>
                    )
                  ) : (
                    <p className="text-xs text-slate-500">الملف جاهز للمعاينة.</p>
                  )}
                </div>

                {activeSubmission.status !== 'pending' && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                      activeSubmission.status === 'approved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                    }`}
                  >
                    <strong>
                      {activeSubmission.status === 'approved'
                        ? 'تم اعتماد هذا الرصيد وتسجيل الدفعة'
                        : 'تم رفض هذا الرصيد'}
                    </strong>
                    {activeSubmission.reviewedByName
                      ? ` بواسطة ${activeSubmission.reviewedByName}`
                      : ''}
                    {activeSubmission.approvedAmount !== null
                      ? ` بمبلغ ${formatAmount(activeSubmission.approvedAmount, fund.currency)}`
                      : ''}
                    {activeSubmission.reviewNote ? ` — ملاحظة: ${activeSubmission.reviewNote}` : ''}
                  </div>
                )}

                {actionError && (
                  <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl p-3">
                    {actionError}
                  </div>
                )}

                {/* Supervisor Approval Controls */}
                {canApproveActive ? (
                  <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          المبلغ المعتمد تسجيله ({fund.currency})
                        </label>
                        <input
                          type="number"
                          step="0.001"
                          min="0.001"
                          max={FIELD_LIMITS.AMOUNT_MAX}
                          value={approvedAmount}
                          onChange={(e) => setApprovedAmount(e.target.value)}
                          dir="ltr"
                          className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-teal-700"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          تاريخ الدفع المعتمد
                        </label>
                        <input
                          type="date"
                          value={paidDate}
                          onChange={(e) => setPaidDate(e.target.value)}
                          dir="ltr"
                          className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-700"
                        />
                      </div>
                    </div>

                    {existingPaidForActive > 0 && activeSubmission.status === 'pending' && (
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={addToExisting}
                          onChange={(e) => setAddToExisting(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        <span>
                          إضافة هذا المبلغ فوق المدفوع المسجل مسبقاً لهذا الشهر (
                          <span className="font-mono font-semibold" dir="ltr">
                            {formatAmount(existingPaidForActive, fund.currency)}
                          </span>
                          )
                        </span>
                      </label>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        ملاحظة المشرف (تظهر للمشترك، اختياري)
                      </label>
                      <input
                        type="text"
                        maxLength={FIELD_LIMITS.NOTE_MAX}
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="مثال: تم التحقق من الرصيد واعتماد السداد"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
                      />
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {[
                          'تم التحقق من الرصيد واعتماد السداد',
                          'الصورة غير واضحة، يرجى إعادة رفع الرصيد',
                          'المبلغ في الرصيد لا يطابق الشهر المحدد',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setReviewNote(preset)}
                            className="px-2 py-1 text-[11px] bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 rounded-md cursor-pointer"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={savingDecision !== null}
                        onClick={() => void handleDecision('approved')}
                        className="flex-1 min-w-[165px] min-h-[44px] px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-4 h-4 shrink-0" />
                        <span>
                          {savingDecision === 'approved'
                            ? 'جارٍ الاعتماد...'
                            : 'موافقة واعتماد الرصيد'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={savingDecision !== null}
                        onClick={() => void handleDecision('rejected')}
                        className="min-w-[125px] min-h-[44px] px-4 bg-white hover:bg-red-50 disabled:opacity-50 border border-red-300 text-red-700 text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4 shrink-0" />
                        <span>
                          {savingDecision === 'rejected' ? 'جارٍ الرفض...' : 'رفض الرصيد'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600">
                    وضع العرض فقط — اعتماد أو رفض هذا الرصيد متاح لمشرف الصندوق المختص أو مدير النظام.
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
