import React, { useMemo } from 'react';
import { MessageCircle } from 'lucide-react';
import type { AdminWhatsAppContact, ManagementWhatsAppContact } from '../supabase';
import { sanitizePhoneForWhatsApp } from '../utils/format';
import { buildContactAdminMessage, getWhatsAppUrl } from '../utils/whatsapp';

interface ContactManagementButtonsProps {
  adminContact: AdminWhatsAppContact | null | undefined;
  fundName: string;
  senderName: string;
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
        ? [{ role: 'admin' as const, name: adminContact.adminName || 'مدير النظام', phone: adminContact.adminPhone }]
        : [];
  return raw.filter((c) => sanitizePhoneForWhatsApp(c.phone).length >= 7);
}

export const ContactManagementButtons: React.FC<ContactManagementButtonsProps> = ({
  adminContact,
  fundName,
  senderName,
  fromMonth,
  toMonth,
  variant = 'stacked',
  emptyMessage,
}) => {
  const validContacts = useMemo(() => getValidContacts(adminContact), [adminContact]);

  const primaryByRole = useMemo(() => {
    const admin = validContacts.find((c) => c.role === 'admin') || null;
    const supervisor = validContacts.find((c) => c.role === 'supervisor') || null;
    return [admin, supervisor].filter((c): c is ManagementWhatsAppContact => c !== null);
  }, [validContacts]);

  const buildHref = (contact: ManagementWhatsAppContact) =>
    getWhatsAppUrl(
      buildContactAdminMessage({
        fundName,
        senderName,
        recipientRole: contact.role,
        recipientName: contact.name,
        fromMonth,
        toMonth,
      }),
      contact.phone
    );

  if (validContacts.length === 0) {
    if (!emptyMessage) return null;
    return <p className="text-xs text-slate-500 text-center py-2">{emptyMessage}</p>;
  }

  if (variant === 'sidebar') {
    return (
      <div className="space-y-1.5">
        {primaryByRole.map((contact) => {
          const isAdmin = contact.role === 'admin';
          return (
            <a
              key={`${contact.role}_${contact.phone}`}
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${isAdmin ? 'مدير النظام' : 'مشرف الصندوق'}: ${contact.name}`}
              className={`w-full h-10 px-3.5 rounded-lg flex items-center gap-2.5 text-xs sm:text-sm font-medium border transition-colors whitespace-nowrap ${
                isAdmin
                  ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                  : 'text-teal-800 bg-teal-50 hover:bg-teal-100 border-teal-200'
              }`}
            >
              <MessageCircle
                className={`w-4 h-4 shrink-0 ${isAdmin ? 'text-emerald-700' : 'text-teal-700'}`}
              />
              <span className="truncate">
                {isAdmin ? 'مراسلة مدير النظام (واتساب)' : 'مراسلة مشرف الصندوق (واتساب)'}
              </span>
            </a>
          );
        })}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {primaryByRole.map((contact) => {
          const isAdmin = contact.role === 'admin';
          return (
            <a
              key={`${contact.role}_${contact.phone}`}
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${isAdmin ? 'مدير النظام' : 'مشرف الصندوق'}: ${contact.name}`}
              className={`min-h-[38px] px-3 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                isAdmin
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAdmin ? 'مراسلة مدير النظام' : 'مراسلة مشرف الصندوق'}
              </span>
            </a>
          );
        })}
      </div>
    );
  }

  // Stacked variant (Reports side panel)
  const hasMultipleInRole = (role: 'admin' | 'supervisor') =>
    validContacts.filter((c) => c.role === role).length > 1;

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">
        {primaryByRole.length > 1
          ? 'اختر جهة التواصل عبر واتساب:'
          : 'التواصل المباشر عبر واتساب:'}
      </p>
      {validContacts.map((contact) => {
        const isAdmin = contact.role === 'admin';
        const roleTitle = isAdmin ? 'مدير النظام' : 'مشرف الصندوق';
        const showNameOnBtn = hasMultipleInRole(contact.role);
        return (
          <div key={`${contact.role}_${contact.phone}`} className="space-y-1">
            <a
              href={buildHref(contact)}
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full min-h-[46px] px-4 text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                isAdmin
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
              }`}
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>
                {showNameOnBtn
                  ? `مراسلة ${roleTitle}: ${contact.name}`
                  : `مراسلة ${roleTitle} عبر واتساب`}
              </span>
            </a>
            {!showNameOnBtn && (
              <p className="text-[11px] text-slate-500 text-center">
                {roleTitle}: {contact.name}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
