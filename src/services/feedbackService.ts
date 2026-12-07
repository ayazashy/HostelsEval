// ============================================================================
// HostelsEval — In-Platform Technical Issues & Suggestions Service (Supabase)
// Uses verified JWT RBAC policies on public.platform_feedback (zero anon access)
// ============================================================================

import { supabase } from './dataConnector';
import type {
  FeedbackCategory,
  FeedbackPageContext,
  FeedbackPriority,
  FeedbackReplyEntry,
  FeedbackStatus,
  PlatformFeedbackTicket,
} from '../types/hostel';
import { sanitizeSafeMediaDataUrl } from '../utils/urlSanitizer';
import { getActiveCallerRole } from '../utils/sessionStore';

export interface PlatformFeedbackRow {
  id: string;
  ticket_number: string;
  category: FeedbackCategory;
  priority: FeedbackPriority;
  title: string;
  description: string;
  page_context: FeedbackPageContext | null;
  screenshot_data_url: string | null;
  submitted_by_role: PlatformFeedbackTicket['submittedByRole'];
  submitted_by_name: string;
  building_id: string | null;
  status: FeedbackStatus;
  admin_reply: string | null;
  replies: FeedbackReplyEntry[] | null;
  has_unread_admin_reply: boolean;
  has_unread_user_reply: boolean;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export const FEEDBACK_CATEGORY_LABELS: Record<
  FeedbackCategory,
  { ar: string; badgeClass: string; hintAr: string }
> = {
  technical_bug: {
    ar: 'خلل تقني / عطل بالمنصة',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    hintAr: 'مشكلة في زر، تحميل الصور، حفظ البلاغ، أو عرض البيانات',
  },
  suggestion: {
    ar: 'اقتراح تطويري / ميزة جديدة',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    hintAr: 'فكرة لتحسين سير العمل أو إضافة تقرير أو أداة مفيدة',
  },
  ui_ux: {
    ar: 'تجربة الاستخدام والواجهة',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
    hintAr: 'ملاحظة على وضوح الخط، الأزرار، أو التنقل بالجوال',
  },
  data_config: {
    ar: 'بيانات وإعدادات المرافق',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    hintAr: 'نقص في عدد المرافق، خطأ في الأجنحة، أو رقم مبنى',
  },
};

export const FEEDBACK_PRIORITY_LABELS: Record<
  FeedbackPriority,
  { ar: string; badgeClass: string }
> = {
  low: { ar: 'منخفضة', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  medium: { ar: 'متوسطة', badgeClass: 'bg-sky-50 text-sky-800 border-sky-200' },
  high: { ar: 'عالية', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  urgent: { ar: 'عاجلة', badgeClass: 'bg-rose-100 text-rose-900 border-rose-300' },
};

export const FEEDBACK_STATUS_LABELS: Record<
  FeedbackStatus,
  { ar: string; badgeClass: string }
> = {
  new: { ar: 'جديد', badgeClass: 'bg-blue-100 text-blue-800 border-blue-200' },
  in_review: { ar: 'قيد المراجعة', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  planned: { ar: 'معتمد للتنفيذ', badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  resolved: { ar: 'تمت المعالجة', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  closed: { ar: 'مغلق', badgeClass: 'bg-slate-200 text-slate-700 border-slate-300' },
};

export const SUBMITTER_ROLE_LABELS: Record<
  PlatformFeedbackTicket['submittedByRole'],
  string
> = {
  leader: 'رائد مبنى',
  maintenance: 'فريق الصيانة',
  cleaning: 'فريق النظافة والآفات',
  viewer: 'متابع المؤشرات',
  admin: 'المشرف العام',
};

function rowToTicket(row: PlatformFeedbackRow): PlatformFeedbackTicket {
  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    category: row.category,
    priority: row.priority,
    title: row.title,
    description: row.description,
    pageContext: row.page_context || {},
    screenshotDataUrl: sanitizeSafeMediaDataUrl(row.screenshot_data_url || undefined),
    submittedByRole: row.submitted_by_role,
    submittedByName: row.submitted_by_name,
    buildingId: row.building_id || undefined,
    status: row.status,
    adminReply: row.admin_reply || undefined,
    replies: Array.isArray(row.replies) ? row.replies : [],
    hasUnreadAdminReply: Boolean(row.has_unread_admin_reply),
    hasUnreadUserReply: Boolean(row.has_unread_user_reply),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at || undefined,
  };
}

function generateFeedbackTicketNumber(): string {
  const stamp = Date.now().toString().slice(-6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `SUP-${stamp}${rand}`;
}

export async function fetchPlatformFeedbackTickets(): Promise<PlatformFeedbackTicket[]> {
  const callerRole = getActiveCallerRole();
  if (callerRole === 'public') {
    return [];
  }

  const { data, error } = await supabase
    .from('platform_feedback')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(250);

  if (error) {
    console.warn('[HostelsEval Feedback] Failed to fetch tickets:', error.message);
    return [];
  }

  return ((data || []) as PlatformFeedbackRow[]).map(rowToTicket);
}

export async function submitPlatformFeedback(params: {
  category: FeedbackCategory;
  priority: FeedbackPriority;
  title: string;
  description: string;
  pageContext: FeedbackPageContext;
  screenshotDataUrl?: string;
  submittedByRole: PlatformFeedbackTicket['submittedByRole'];
  submittedByName: string;
  buildingId?: string;
}): Promise<{ success: boolean; ticket?: PlatformFeedbackTicket; error?: string }> {
  const callerRole = getActiveCallerRole();
  if (callerRole === 'public') {
    return { success: false, error: 'يجب تسجيل الدخول أولاً لإرسال بلاغ تقني أو اقتراح.' };
  }

  const cleanTitle = params.title.trim();
  const cleanDescription = params.description.trim();
  if (cleanTitle.length < 2) {
    return { success: false, error: 'يرجى كتابة عنوان مختصر وواضح (حرفان على الأقل).' };
  }
  if (cleanDescription.length < 3) {
    return { success: false, error: 'يرجى توضيح تفاصيل المشكلة أو الاقتراح.' };
  }

  const safeScreenshot = sanitizeSafeMediaDataUrl(params.screenshotDataUrl);
  if (params.screenshotDataUrl && !safeScreenshot) {
    return { success: false, error: 'صيغة الصورة المرفقة غير صالحة أو غير مدعومة.' };
  }

  const nowIso = new Date().toISOString();
  const newId = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const ticketNumber = generateFeedbackTicketNumber();

  const row = {
    id: newId,
    ticket_number: ticketNumber,
    category: params.category,
    priority: params.priority,
    title: cleanTitle.slice(0, 180),
    description: cleanDescription.slice(0, 4000),
    page_context: {
      ...params.pageContext,
      capturedAt: nowIso,
    },
    screenshot_data_url: safeScreenshot || null,
    submitted_by_role: params.submittedByRole,
    submitted_by_name: params.submittedByName.trim().slice(0, 120) || 'مستخدم المنصة',
    building_id: params.buildingId ? params.buildingId.toUpperCase() : null,
    status: 'new' as const,
    admin_reply: null,
    replies: [] as FeedbackReplyEntry[],
    has_unread_admin_reply: false,
    has_unread_user_reply: true,
    created_at: nowIso,
    updated_at: nowIso,
    resolved_at: null,
  };

  const { data, error } = await supabase
    .from('platform_feedback')
    .insert(row)
    .select('*')
    .single();

  if (error) {
    return {
      success: false,
      error: error.message || 'تعذر حفظ البلاغ التقني في قاعدة البيانات',
    };
  }

  return {
    success: true,
    ticket: rowToTicket(data as PlatformFeedbackRow),
  };
}

export async function appendFeedbackReply(
  ticket: PlatformFeedbackTicket,
  message: string,
  senderName: string,
  senderRole: FeedbackReplyEntry['senderRole']
): Promise<{ success: boolean; ticket?: PlatformFeedbackTicket; error?: string }> {
  const cleanMsg = message.trim();
  if (!cleanMsg) {
    return { success: false, error: 'يرجى كتابة نص الرد أولاً.' };
  }

  const nowIso = new Date().toISOString();
  const entry: FeedbackReplyEntry = {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    senderRole,
    senderName: senderName.trim().slice(0, 100) || 'مستخدم',
    message: cleanMsg.slice(0, 2000),
    timestamp: nowIso,
  };

  const nextReplies = [...(ticket.replies || []), entry];
  const isAdminSender = senderRole === 'admin';

  const updatePayload: Record<string, unknown> = {
    replies: nextReplies,
    updated_at: nowIso,
    has_unread_admin_reply: isAdminSender ? true : false,
    has_unread_user_reply: isAdminSender ? false : true,
  };

  if (isAdminSender) {
    updatePayload.admin_reply = cleanMsg.slice(0, 4000);
    if (ticket.status === 'new') {
      updatePayload.status = 'in_review';
    }
  }

  const { data, error } = await supabase
    .from('platform_feedback')
    .update(updatePayload)
    .eq('id', ticket.id)
    .select('*')
    .single();

  if (error) {
    return { success: false, error: error.message || 'تعذر إرسال الرد' };
  }

  return { success: true, ticket: rowToTicket(data as PlatformFeedbackRow) };
}

export async function updateFeedbackWorkflow(
  ticket: PlatformFeedbackTicket,
  updates: {
    status: FeedbackStatus;
    adminReply?: string;
    adminName?: string;
  }
): Promise<{ success: boolean; ticket?: PlatformFeedbackTicket; error?: string }> {
  const nowIso = new Date().toISOString();
  const trimmedReply = updates.adminReply?.trim();
  const nextReplies = [...(ticket.replies || [])];

  if (trimmedReply && trimmedReply !== ticket.adminReply) {
    nextReplies.push({
      id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderRole: 'admin',
      senderName: updates.adminName || 'المشرف العام',
      message: trimmedReply.slice(0, 2000),
      timestamp: nowIso,
    });
  }

  const isClosedState = updates.status === 'resolved' || updates.status === 'closed';
  const payload = {
    status: updates.status,
    admin_reply: trimmedReply ? trimmedReply.slice(0, 4000) : ticket.adminReply || null,
    replies: nextReplies,
    has_unread_admin_reply: trimmedReply ? true : ticket.hasUnreadAdminReply,
    has_unread_user_reply: false,
    resolved_at: isClosedState ? ticket.resolvedAt || nowIso : null,
    updated_at: nowIso,
  };

  const { data, error } = await supabase
    .from('platform_feedback')
    .update(payload)
    .eq('id', ticket.id)
    .select('*')
    .single();

  if (error) {
    return { success: false, error: error.message || 'تعذر تحديث حالة التذكرة' };
  }

  return { success: true, ticket: rowToTicket(data as PlatformFeedbackRow) };
}

export async function markFeedbackReadByViewer(
  ticket: PlatformFeedbackTicket,
  viewerIsAdmin: boolean
): Promise<void> {
  if (viewerIsAdmin && !ticket.hasUnreadUserReply) return;
  if (!viewerIsAdmin && !ticket.hasUnreadAdminReply) return;

  const updatePayload = viewerIsAdmin
    ? { has_unread_user_reply: false }
    : { has_unread_admin_reply: false };

  await supabase.from('platform_feedback').update(updatePayload).eq('id', ticket.id);
}

export async function deleteFeedbackTicket(
  ticketId: string
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from('platform_feedback').delete().eq('id', ticketId);
  if (error) {
    return { success: false, error: error.message };
  }
  return { success: true };
}

export function subscribeToPlatformFeedback(onChange: () => void): () => void {
  const callerRole = getActiveCallerRole();
  if (callerRole === 'public') {
    return () => {};
  }

  const channel = supabase
    .channel(`hostelseval_feedback_${callerRole}_${Date.now()}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'platform_feedback' },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
