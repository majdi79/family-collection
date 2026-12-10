import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, UserPlus } from 'lucide-react';
import type { ManagementSubscriber } from '../supabase';
import { FamilyMember, UserFund } from '../types';
import { getCurrentMonthKey } from '../utils/format';

export type ManagementRoleKey = 'admin' | 'supervisor';

export const ManagementRoleBadge: React.FC<{ role?: ManagementRoleKey | null }> = ({ role }) => {
  if (!role) return null;
  if (role === 'admin') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
        مدير النظام
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
      مشرف الصندوق
    </span>
  );
};

interface ManagementEnrollmentBannerProps {
  fund: UserFund;
  members: FamilyMember[];
  unenrolledSubscribers: ManagementSubscriber[];
  canEnroll: boolean;
  onEnroll: (params: { monthlyAmount: number; startMonth: string }) => Promise<void>;
}

export const ManagementEnrollmentBanner: React.FC<ManagementEnrollmentBannerProps> = ({
  fund,
  members,
  unenrolledSubscribers,
  canEnroll,
  onEnroll,
}) => {
  const defaults = useMemo(() => {
    const freq = new Map<number, number>();
    let earliestStart = '';

    members.forEach((m) => {
      if (!m.isActive) return;
      if (m.monthlyAmount > 0) {
        freq.set(m.monthlyAmount, (freq.get(m.monthlyAmount) || 0) + 1);
      }
      if (/^\d{4}-\d{2}$/.test(m.startMonth)) {
        if (!earliestStart || m.startMonth < earliestStart) {
          earliestStart = m.startMonth;
        }
      }
    });

    let topAmount = 0;
    let topCount = 0;
    freq.forEach((count, amt) => {
      if (count > topCount) {
        topCount = count;
        topAmount = amt;
      }
    });

    return {
      monthlyAmount: topAmount > 0 ? String(topAmount) : '10',
      startMonth: earliestStart || getCurrentMonthKey(),
    };
  }, [members]);

  const [monthlyAmount, setMonthlyAmount] = useState(defaults.monthlyAmount);
  const [startMonth, setStartMonth] = useState(defaults.startMonth);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMonthlyAmount(defaults.monthlyAmount);
    setStartMonth(defaults.startMonth);
  }, [defaults.monthlyAmount, defaults.startMonth]);

  if (!canEnroll || unenrolledSubscribers.length === 0) return null;

  const handleEnroll = async () => {
    setError(null);
    const parsedAmount = Number(monthlyAmount);
    if (Number.isNaN(parsedAmount) || parsedAmount < 0) {
      setError('يرجى إدخال قيمة اشتراك شهري صحيحة.');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(startMonth)) {
      setError('يرجى اختيار شهر بداية صحيح.');
      return;
    }
    setSubmitting(true);
    try {
      await onEnroll({
        monthlyAmount: parsedAmount,
        startMonth,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إدراج الحسابات ضمن الأعضاء المشتركين.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-4 space-y-3 no-print">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            <span>إدراج مدير النظام ومشرف الصندوق ضمن الأعضاء المشتركين والتقارير</span>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            الحسابات الإدارية التالية غير مدرجة بعد في سجل المشتركين، وبإدراجها ستظهر تلقائياً في
            التقرير الشهري، وتقرير الفترة المحددة، والتقارير الفردية والمفصلة، ودفتر التحصيل:
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {unenrolledSubscribers.map((sub) => (
              <span
                key={sub.profileId}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-xs font-medium text-slate-800"
              >
                <span>{sub.fullName}</span>
                <ManagementRoleBadge role={sub.role} />
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 shrink-0">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              الاشتراك الشهري ({fund.currency})
            </label>
            <input
              type="number"
              min="0"
              step="0.5"
              value={monthlyAmount}
              onChange={(e) => setMonthlyAmount(e.target.value)}
              dir="ltr"
              className="w-28 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              بداية الاشتراك
            </label>
            <input
              type="month"
              value={startMonth}
              onChange={(e) => {
                if (e.target.value) setStartMonth(e.target.value);
              }}
              dir="ltr"
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900"
            />
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleEnroll()}
            className="h-10 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>{submitting ? 'جارٍ الإدراج...' : 'إدراجهم كمشتركين في التقارير'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </div>
      )}
    </div>
  );
};
