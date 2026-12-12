import React, { useMemo, useState } from 'react';
import { Edit3, FileText, Phone, Search, ShieldCheck, UserPlus } from 'lucide-react';
import type { ManagementSubscriber } from '../supabase';
import { FamilyMember, MonthlyPayment, UserFund } from '../types';
import {
  BEREAVEMENT_FUND_NAME,
  computeBereavementSplit,
  formatAmount,
  formatMonthArabic,
} from '../utils/format';
import {
  ManagementEnrollmentBanner,
  ManagementRoleBadge,
  ManagementRoleKey,
} from './ManagementEnrollmentBanner';

interface MembersViewProps {
  fund: UserFund;
  members: FamilyMember[];
  payments: MonthlyPayment[];
  canManageMembers: boolean;
  hideSubscriptionDetails?: boolean;
  ownMemberId?: string | null;
  memberRoleMap?: Record<string, ManagementRoleKey>;
  unenrolledManagementSubscribers?: ManagementSubscriber[];
  onEnrollManagementSubscribers?: (params: {
    monthlyAmount: number;
    startMonth: string;
  }) => Promise<void>;
  onOpenAddMember: () => void;
  onOpenEditMember: (member: FamilyMember) => void;
  onOpenMemberStatement: (member: FamilyMember) => void;
}

export const MembersView: React.FC<MembersViewProps> = ({
  fund,
  members,
  payments,
  canManageMembers,
  hideSubscriptionDetails = false,
  ownMemberId = null,
  memberRoleMap = {},
  unenrolledManagementSubscribers = [],
  onEnrollManagementSubscribers,
  onOpenAddMember,
  onOpenEditMember,
  onOpenMemberStatement,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilter, setShowFilter] = useState<'all' | 'active' | 'paused'>('all');

  const activeMembers = useMemo(() => members.filter((m) => m.isActive), [members]);
  const pausedMembers = useMemo(() => members.filter((m) => !m.isActive), [members]);
  const monthlyRecurringTotal = useMemo(
    () => (hideSubscriptionDetails ? 0 : activeMembers.reduce((sum, m) => sum + m.monthlyAmount, 0)),
    [activeMembers, hideSubscriptionDetails]
  );
  const monthlyBereavementTotal = useMemo(
    () =>
      hideSubscriptionDetails
        ? 0
        : activeMembers.reduce(
            (sum, m) =>
              sum + computeBereavementSplit(m.monthlyAmount, m.monthlyAmount).bereavementExpected,
            0
          ),
    [activeMembers, hideSubscriptionDetails]
  );
  const monthlyNetFundTotal = useMemo(
    () => Math.max(0, Math.round((monthlyRecurringTotal - monthlyBereavementTotal) * 1000) / 1000),
    [monthlyRecurringTotal, monthlyBereavementTotal]
  );

  const totalPaidByMember = useMemo(() => {
    const map = new Map<string, number>();
    if (hideSubscriptionDetails) return map;
    payments.forEach((p) => {
      map.set(p.memberId, (map.get(p.memberId) || 0) + p.paidAmount);
    });
    return map;
  }, [payments, hideSubscriptionDetails]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (showFilter === 'active' && !m.isActive) return false;
      if (showFilter === 'paused' && m.isActive) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.relation.toLowerCase().includes(q) ||
        m.phone.includes(q)
      );
    });
  }, [members, searchQuery, showFilter]);

  const showActionsColumn = !hideSubscriptionDetails || Boolean(ownMemberId);

  return (
    <div className="space-y-6">
      {!hideSubscriptionDetails && onEnrollManagementSubscribers && (
        <ManagementEnrollmentBanner
          fund={fund}
          members={members}
          unenrolledSubscribers={unenrolledManagementSubscribers}
          canEnroll={canManageMembers}
          onEnroll={onEnrollManagementSubscribers}
        />
      )}

      {/* Summary Strip */}
      {hideSubscriptionDetails ? (
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">إجمالي المشتركين في الصندوق</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {members.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {activeMembers.length} نشط · {pausedMembers.length} موقوف مؤقتاً
            </p>
          </div>

          <div className="p-4 sm:p-5 flex items-start gap-3 bg-slate-50/60">
            <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-700 shrink-0 mt-0.5">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800">دليل المشتركين (بدون بيانات الاشتراكات)</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                يمكنك الاطلاع على أسماء جميع المشتركين في العائلة وحالة عضويتهم، مع إخفاء مبالغ
                الاشتراكات وسجل الدفعات حفاظاً على خصوصية كل مشترك.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">إجمالي الأفراد</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {members.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {activeMembers.length} نشط · {pausedMembers.length} موقوف مؤقتاً
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">إجمالي الاشتراكات الشهرية المقررة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-teal-700 mt-1" dir="ltr">
              {formatAmount(monthlyRecurringTotal, fund.currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              منها{' '}
              <span className="font-mono font-semibold text-teal-800" dir="ltr">
                {formatAmount(monthlyBereavementTotal, fund.currency)}
              </span>{' '}
              لـ ({BEREAVEMENT_FUND_NAME}) · الصافي{' '}
              <span className="font-mono font-semibold text-emerald-700" dir="ltr">
                {formatAmount(monthlyNetFundTotal, fund.currency)}
              </span>
            </p>
          </div>

          <div className="p-4 sm:p-5 flex items-center justify-between sm:justify-end">
            {canManageMembers ? (
              <>
                <div className="sm:hidden">
                  <p className="text-xs text-slate-500">إدارة القائمة</p>
                  <p className="text-sm font-medium text-slate-800 mt-0.5">أضف فرداً جديداً للعائلة</p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAddMember}
                  className="h-11 px-5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>إضافة فرد جديد</span>
                </button>
              </>
            ) : (
              <p className="text-xs text-slate-500">وضع العرض فقط (صلاحية القراءة)</p>
            )}
          </div>
        </div>
      )}

      {/* Members Directory */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث في قائمة المشتركين..."
              className="w-full h-10 pr-10 pl-3.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: `الكل (${members.length})` },
                { id: 'active', label: `النشطون (${activeMembers.length})` },
                { id: 'paused', label: `موقوفون (${pausedMembers.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setShowFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[34px] ${
                  showFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">
            {members.length === 0
              ? canManageMembers
                ? 'لم يتم إضافة أي أفراد بعد. اضغط على "إضافة فرد جديد" للبدء.'
                : 'لا توجد سجلات مشتركين متاحة للعرض حالياً.'
              : 'لا توجد نتائج مطابقة للبحث.'}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-right font-medium px-5 py-3">الاسم والصلة</th>
                    <th className="text-left font-medium px-4 py-3">رقم الواتساب</th>
                    {!hideSubscriptionDetails && (
                      <>
                        <th className="text-left font-medium px-4 py-3">الاشتراك الشهري</th>
                        <th className="text-left font-medium px-4 py-3">إجمالي ما دفعه</th>
                      </>
                    )}
                    <th className="text-right font-medium px-4 py-3">الحالة</th>
                    {showActionsColumn && (
                      <th className="text-left font-medium px-5 py-3">الإجراءات</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((member) => {
                    const lifetimePaid = totalPaidByMember.get(member.id) || 0;
                    const isOwnRow = Boolean(ownMemberId && member.id === ownMemberId);
                    const subtitleParts = hideSubscriptionDetails
                      ? [member.relation].filter(Boolean)
                      : [
                          member.relation,
                          member.startMonth ? `منذ ${formatMonthArabic(member.startMonth)}` : '',
                        ].filter(Boolean);

                    return (
                      <tr
                        key={member.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          hideSubscriptionDetails && isOwnRow ? 'bg-teal-50/30' : ''
                        }`}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">{member.name}</span>
                            <ManagementRoleBadge role={memberRoleMap[member.id]} />
                            {hideSubscriptionDetails && isOwnRow && (
                              <span className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded bg-teal-100 text-teal-800 border border-teal-200">
                                سجلي
                              </span>
                            )}
                          </div>
                          {subtitleParts.length > 0 && (
                            <div className="text-xs text-slate-500 mt-0.5">
                              {subtitleParts.join(' · ')}
                            </div>
                          )}
                        </td>
                        <td
                          className="px-4 py-3.5 text-left font-mono tabular-nums text-slate-600"
                          dir="ltr"
                        >
                          {member.phone || (
                            <span className="text-slate-400 font-sans">غير مسجل</span>
                          )}
                        </td>
                        {!hideSubscriptionDetails && (
                          <>
                            <td className="px-4 py-3.5 text-left" dir="ltr">
                              <div className="font-mono tabular-nums font-semibold text-slate-900">
                                {formatAmount(member.monthlyAmount, fund.currency)}
                              </div>
                              {member.monthlyAmount > 0 &&
                                (() => {
                                  const split = computeBereavementSplit(
                                    member.monthlyAmount,
                                    member.monthlyAmount
                                  );
                                  return (
                                    <div
                                      className="text-[11px] text-slate-500 mt-0.5 font-sans"
                                      dir="rtl"
                                    >
                                      وفاة:{' '}
                                      <span className="font-mono text-teal-800" dir="ltr">
                                        {formatAmount(split.bereavementExpected, fund.currency)}
                                      </span>{' '}
                                      · صافي:{' '}
                                      <span className="font-mono text-emerald-700" dir="ltr">
                                        {formatAmount(split.netFundExpected, fund.currency)}
                                      </span>
                                    </div>
                                  );
                                })()}
                            </td>
                            <td
                              className="px-4 py-3.5 text-left font-mono tabular-nums text-emerald-700"
                              dir="ltr"
                            >
                              {formatAmount(lifetimePaid, fund.currency)}
                            </td>
                          </>
                        )}
                        <td className="px-4 py-3.5 text-right">
                          <span
                            className={`text-xs font-semibold ${
                              member.isActive ? 'text-teal-700' : 'text-slate-400'
                            }`}
                          >
                            {member.isActive ? 'نشط' : 'موقوف'}
                          </span>
                        </td>
                        {showActionsColumn && (
                          <td className="px-5 py-3.5">
                            <div className="flex items-center justify-end gap-2">
                              {(!hideSubscriptionDetails || isOwnRow) && (
                                <button
                                  type="button"
                                  onClick={() => onOpenMemberStatement(member)}
                                  className="h-9 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>{hideSubscriptionDetails ? 'تقريري الشخصي' : 'تقرير فردي'}</span>
                                </button>
                              )}
                              {!hideSubscriptionDetails && canManageMembers && (
                                <button
                                  type="button"
                                  onClick={() => onOpenEditMember(member)}
                                  className="h-9 px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>تعديل</span>
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-slate-200">
              {filtered.map((member) => {
                const isOwnRow = Boolean(ownMemberId && member.id === ownMemberId);
                return (
                  <div
                    key={member.id}
                    className={`p-4 space-y-3 ${
                      hideSubscriptionDetails && isOwnRow ? 'bg-teal-50/30' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-base font-bold text-slate-900 break-words">
                            {member.name}
                          </span>
                          <ManagementRoleBadge role={memberRoleMap[member.id]} />
                          {hideSubscriptionDetails && isOwnRow && (
                            <span className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded bg-teal-100 text-teal-800 border border-teal-200">
                              سجلي
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          <span
                            className={
                              member.isActive ? 'text-teal-700 font-medium' : 'text-slate-400'
                            }
                          >
                            {member.isActive ? 'نشط' : 'موقوف'}
                          </span>
                          {member.relation ? ` · ${member.relation}` : ''}
                          {!hideSubscriptionDetails && member.startMonth
                            ? ` · منذ ${formatMonthArabic(member.startMonth)}`
                            : ''}
                        </div>
                        {member.phone && (
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                            <Phone className="w-3 h-3 shrink-0" />
                            <span dir="ltr" className="font-mono tabular-nums">
                              {member.phone}
                            </span>
                          </div>
                        )}
                      </div>

                      {!hideSubscriptionDetails && (
                        <div className="text-left shrink-0" dir="ltr">
                          <div className="text-sm font-mono font-bold tabular-nums text-slate-900">
                            {formatAmount(member.monthlyAmount, fund.currency)}
                          </div>
                          <div className="text-[11px] text-slate-500">شهرياً</div>
                        </div>
                      )}
                    </div>

                    {(!hideSubscriptionDetails || isOwnRow) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenMemberStatement(member)}
                          className="flex-1 min-h-[44px] px-3 bg-emerald-50 active:bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <FileText className="w-4 h-4" />
                          <span>
                            {hideSubscriptionDetails ? 'كشف وتقريري الشخصي' : 'كشف وتقرير فردي'}
                          </span>
                        </button>
                        {!hideSubscriptionDetails && canManageMembers && (
                          <button
                            type="button"
                            onClick={() => onOpenEditMember(member)}
                            className="min-h-[44px] px-4 bg-white border border-slate-200 active:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Edit3 className="w-4 h-4" />
                            <span>تعديل</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
