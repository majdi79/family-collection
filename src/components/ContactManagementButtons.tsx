import React, { useMemo } from 'react';
import { MessageCircle } from 'lucide-react';
import type { AdminWhatsAppContact, ManagementWhatsAppContact } from '../supabase';
import { sanitizePhoneForWhatsApp } from '../utils/format';
import { normalizeSupervisorScope } from '../utils/permissions';
import { buildContactAdminMessage, getWhatsAppUrl } from '../utils/whatsapp';

export type ContactFundContext = 'monthly' | 'ramadan' | 'all';

interface ContactManagementButtonsProps {
  adminContact: AdminWhatsAppContact | null | undefined;
  fundName: string;
  senderName: string;
  fundContext?: ContactFundContext;
  fromMonth?: string;
  toMonth?: string;
  variant?: 'stacked' | 'inline' | 'sidebar';
  emptyMessage?: string;
}

function getValidContacts(
  adminContact: AdminWhatsAppContact | null | undefined
): ManagementWhatsAppContact[] {
  if (!adminContact) return [];
  const raw =
    Array.isArray(adminContact.contacts) && adminContact.contacts.length > 0
      ? adminContact.contacts
      : adminContact.adminPhone
        ? [
            {
              role: 'admin' as const,
              name: adminContact.adminName || 'مدير النظام',
              phone: adminContact.adminPhone,
            },
          ]
        : [];
  return raw.filter((c) => sanitizePhoneForWhatsApp(c.phone).length >= 7);
}

function matchesFundContext(
  contact: ManagementWhatsAppContact,
  fundContext: ContactFundContext
): boolean {
  if (contact.role === 'admin') return true;
  if (fundContext === 'all') return true;
  const scope = normalizeSupervisorScope(contact.supervisorScope);
  return scope === 'both' || scope === fundContext;
}

interface ContactDisplayMeta {
  title: string;
  shortLabel: string;
  sidebarLabel: string;
  accent: 'emerald' | 'teal' | 'amber';
}

function getContactDisplayMeta(
  contact: ManagementWhatsAppContact,
  fundContext: ContactFundContext
): ContactDisplayMeta {
  if (contact.role === 'admin') {
    return {
      title: 'مدير النظام',
      shortLabel: 'مراسلة مدير النظام',
      sidebarLabel: 'مراسلة مدير النظام (واتساب)',
      accent: 'emerald',
    };
  }

  const scope = normalizeSupervisorScope(contact.supervisorScope);
  if (fundContext === 'ramadan' || (fundContext === 'all' && scope === 'ramadan')) {
    return {
      title: 'مشرف صندوق شهر رمضان',
      shortLabel: 'مراسلة مشرف صندوق رمضان',
      sidebarLabel: 'مراسلة مشرف صندوق رمضان',
      accent: 'amber',
    };
  }

  if (fundContext === 'monthly' || (fundContext === 'all' && scope === 'monthly')) {
    return {
      title: 'مشرف صندوق الجمع الشهري',
      shortLabel: 'مراسلة مشرف الصندوق الشهري',
      sidebarLabel: 'مراسلة مشرف الصندوق الشهري',
      accent: 'teal',
    };
  }

  return {
    title: 'مشرف الصندوقين (الشهري ورمضان)',
    shortLabel: 'مراسلة مشرف الصندوقين',
    sidebarLabel: 'مراسلة مشرف الصندوقين',
    accent: 'teal',
  };
}

const SIDEBAR_ACCENT_STYLES: Record<ContactDisplayMeta['accent'], { btn: string; icon: string }> = {
  emerald: {
    btn: 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200',
    icon: 'text-emerald-700',
  },
  teal: {
    btn: 'text-teal-800 bg-teal-50 hover:bg-teal-100 border-teal-200',
    icon: 'text-teal-700',
  },
  amber: {
    btn: 'text-amber-900 bg-amber-50 hover:bg-amber-100 border-amber-200',
    icon: 'text-amber-700',
  },
};

const SOLID_ACCENT_STYLES: Record<ContactDisplayMeta['accent'], string> = {
  emerald: 'bg-emerald-700 hover:bg-emerald-800 text-white',
  teal: 'bg-teal-700 hover:bg-teal-800 text-white',
  amber: 'bg-amber-600 hover:bg-amber-700 text-white',
};

export const ContactManagementButtons: React.FC<ContactManagementButtonsProps> = ({
  adminContact,
  fundName,
  senderName,
  fundContext = 'all',
  fromMonth,
  toMonth,
  variant = 'stacked',
  emptyMessage,
}) => {
  const contextualContacts = useMemo(() => {
    const all = getValidContacts(adminContact);
    return all.filter((c) => matchesFundContext(c, fundContext));
  }, [adminContact, fundContext]);

  // For compact sidebar/inline layouts: show primary admin + every matching supervisor for this fund position
  const compactContacts = useMemo(() => {
    const primaryAdmin = contextualContacts.find((c) => c.role === 'admin') || null;
    const supervisors = contextualContacts.filter((c) => c.role === 'supervisor');
    return [...(primaryAdmin ? [primaryAdmin] : []), ...supervisors];
  }, [contextualContacts]);

  const buildHref = (contact: ManagementWhatsAppContact) =>
    getWhatsAppUrl(
      buildContactAdminMessage({
        fundName,
        senderName,
        recipientRole: contact.role,
        recipientName: contact.name,
        supervisorScope: contact.supervisorScope,
        fundContext,
        fromMonth,
        toMonth,
      }),
      contact.phone
    );

  if (contextualContacts.length === 0) {
    if (!emptyMessage) return null;
    return <p className="text-xs text-slate-500 text-center py-2">{emptyMessage}</p>;
  }

  const countByLabel = (list: ManagementWhatsAppContact[], label: string) =>
    list.filter((item) => getContactDisplayMeta(item, fundContext).shortLabel === label).length;

  if (variant === 'sidebar') {
    return (
      <div className="space-y-1.5">
        {compactContacts.map((contact) => {
          const meta = getContactDisplayMeta(contact, fundContext);
          const style = SIDEBAR_ACCENT_STYLES[meta.accent];
          const needsNameDisambiguation = countByLabel(compactContacts, meta.shortLabel) > 1;
          const label = needsNameDisambiguation
            ? `${meta.sidebarLabel}: ${contact.name}`
            : meta.sidebarLabel;

          return (
            <a
              key={`${contact.role}_${contact.supervisorScope ?? 'admin'}_${contact.phone}`}
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${meta.title}: ${contact.name}`}
              className={`w-full h-10 px-3.5 rounded-lg flex items-center gap-2.5 text-xs sm:text-sm font-medium border transition-colors whitespace-nowrap ${style.btn}`}
            >
              <MessageCircle className={`w-4 h-4 shrink-0 ${style.icon}`} />
              <span className="truncate">{label}</span>
            </a>
          );
        })}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {compactContacts.map((contact) => {
          const meta = getContactDisplayMeta(contact, fundContext);
          const needsNameDisambiguation = countByLabel(compactContacts, meta.shortLabel) > 1;
          const label = needsNameDisambiguation
            ? `${meta.shortLabel} (${contact.name})`
            : meta.shortLabel;

          return (
            <a
              key={`${contact.role}_${contact.supervisorScope ?? 'admin'}_${contact.phone}`}
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${meta.title}: ${contact.name}`}
              className={`min-h-[38px] px-3 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${SOLID_ACCENT_STYLES[meta.accent]}`}
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </a>
          );
        })}
      </div>
    );
  }

  // Stacked variant (Reports side panels)
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">
        {contextualContacts.length > 1
          ? 'اختر جهة التواصل عبر واتساب:'
          : 'التواصل المباشر عبر واتساب:'}
      </p>
      {contextualContacts.map((contact) => {
        const meta = getContactDisplayMeta(contact, fundContext);
        const showNameOnBtn = countByLabel(contextualContacts, meta.shortLabel) > 1;
        return (
          <div
            key={`${contact.role}_${contact.supervisorScope ?? 'admin'}_${contact.phone}`}
            className="space-y-1"
          >
            <a
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full min-h-[46px] px-4 text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${SOLID_ACCENT_STYLES[meta.accent]}`}
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>
                {showNameOnBtn
                  ? `${meta.shortLabel}: ${contact.name}`
                  : `${meta.shortLabel} عبر واتساب`}
              </span>
            </a>
            {!showNameOnBtn && (
              <p className="text-[11px] text-slate-500 text-center">
                {meta.title}: {contact.name}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
