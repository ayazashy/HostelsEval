// ============================================================================
// مركز الدعم التقني والمقترحات داخل المنصة (In-Platform Support & Suggestions Hub)
// يتيح لرواد المباني وفريق الصيانة والنظافة والمتابعين إرسال المشاكل التقنية
// والاقتراحات التطويرية مباشرة ومتابعة ردود المشرف العام
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  FeedbackCategory,
  FeedbackPageContext,
  FeedbackPriority,
  PlatformFeedbackTicket,
} from '../../types/hostel';
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_PRIORITY_LABELS,
  FEEDBACK_STATUS_LABELS,
  appendFeedbackReply,
  fetchPlatformFeedbackTickets,
  markFeedbackReadByViewer,
  submitPlatformFeedback,
  subscribeToPlatformFeedback,
} from '../../services/feedbackService';
import { compressAndWatermarkImage, formatStandardDate } from '../../utils/imageCompressor';
import { ImageViewerModal } from '../Common/ImageViewerModal';
import {
  Bug,
  Camera,
  CheckCircle2,
  Clock,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X,
  AlertCircle,
  MessageCircle,
  Maximize2,
} from 'lucide-react';

interface PlatformFeedbackModalProps {
  submittedByRole: PlatformFeedbackTicket['submittedByRole'];
  submittedByName: string;
  buildingId?: string;
  activeView: string;
  onClose: () => void;
  onUnreadCountChange?: (count: number) => void;
}

const VIEW_LABELS_AR: Record<string, string> = {
  campus: 'خريطة المجمع الرئيسية',
  building_detail: 'تفاصيل المبنى',
  leaders_kpi: 'لوحة مؤشرات رواد المباني',
  leader_portal: 'بوابة تقييم رائد المبنى',
  maintenance_portal: 'بوابة الصيانة وماكسمو',
  admin_panel: 'لوحة تحكم المشرف العام',
};

export const PlatformFeedbackModal: React.FC<PlatformFeedbackModalProps> = ({
  submittedByRole,
  submittedByName,
  buildingId,
  activeView,
  onClose,
  onUnreadCountChange,
}) => {
  const [tab, setTab] = useState<'new' | 'my_tickets'>('new');
  const [category, setCategory] = useState<FeedbackCategory>('technical_bug');
  const [priority, setPriority] = useState<FeedbackPriority>('medium');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | undefined>(undefined);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<PlatformFeedbackTicket | null>(null);

  const [tickets, setTickets] = useState<PlatformFeedbackTicket[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(true);
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const [replyDraftById, setReplyDraftById] = useState<Record<string, string>>({});
  const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      fetchPlatformFeedbackTickets()
        .then((list) => {
          if (!active) return;
          setTickets(list);
          onUnreadCountChange?.(list.filter((t) => t.hasUnreadAdminReply).length);
        })
        .finally(() => {
          if (active) setIsLoadingTickets(false);
        });
    };

    refresh();
    const unsub = subscribeToPlatformFeedback(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, [onUnreadCountChange]);

  const unreadCount = tickets.filter((t) => t.hasUnreadAdminReply).length;

  const capturedContext: FeedbackPageContext = {
    activeView: VIEW_LABELS_AR[activeView] || activeView,
    buildingId: buildingId || undefined,
    viewport:
      typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : undefined,
  };

  const handleScreenshotChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setIsCompressingImage(true);
    try {
      const res = await compressAndWatermarkImage(file, {
        fixtureId: buildingId ? `SUPPORT-${buildingId}` : 'SUPPORT',
        inspectorName: submittedByName,
      });
      setScreenshotDataUrl(res.base64);
    } catch (err: any) {
      setFormError(err?.message || 'تعذر معالجة لقطة الشاشة المرفقة');
    } finally {
      setIsCompressingImage(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      const res = await submitPlatformFeedback({
        category,
        priority,
        title,
        description,
        pageContext: capturedContext,
        screenshotDataUrl,
        submittedByRole,
        submittedByName,
        buildingId,
      });
      if (!res.success || !res.ticket) {
        setFormError(res.error || 'تعذر إرسال التذكرة');
        return;
      }
      setSubmittedTicket(res.ticket);
      setTitle('');
      setDescription('');
      setScreenshotDataUrl(undefined);
      setTickets((prev) => [res.ticket!, ...prev]);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExpandTicket = async (ticket: PlatformFeedbackTicket) => {
    const nextOpen = expandedTicketId === ticket.id ? null : ticket.id;
    setExpandedTicketId(nextOpen);
    if (nextOpen && ticket.hasUnreadAdminReply) {
      await markFeedbackReadByViewer(ticket, false);
      setTickets((prev) => {
        const updated = prev.map((t) =>
          t.id === ticket.id ? { ...t, hasUnreadAdminReply: false } : t
        );
        onUnreadCountChange?.(updated.filter((t) => t.hasUnreadAdminReply).length);
        return updated;
      });
    }
  };

  const handleSendReply = async (ticket: PlatformFeedbackTicket) => {
    const msg = replyDraftById[ticket.id] || '';
    if (!msg.trim()) return;
    setSendingReplyId(ticket.id);
    try {
      const senderRole = submittedByRole === 'admin' ? 'admin' : submittedByRole;
      const res = await appendFeedbackReply(ticket, msg, submittedByName, senderRole);
      if (res.success && res.ticket) {
        setReplyDraftById((prev) => ({ ...prev, [ticket.id]: '' }));
        setTickets((prev) => prev.map((t) => (t.id === ticket.id ? res.ticket! : t)));
      }
    } finally {
      setSendingReplyId(null);
    }
  };

  const renderCategoryIcon = (cat: FeedbackCategory) => {
    if (cat === 'technical_bug') return <Bug className="w-4 h-4 text-rose-600" />;
    if (cat === 'suggestion') return <Lightbulb className="w-4 h-4 text-blue-600" />;
    if (cat === 'ui_ux') return <Sparkles className="w-4 h-4 text-violet-600" />;
    return <Settings2 className="w-4 h-4 text-amber-600" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <MessageSquarePlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                الدعم التقني والمقترحات التطويرية
              </h2>
              <p className="text-[11px] text-slate-500">
                أرسل أي مشكلة تقنية أو فكرة تطويرية مباشرة لإدارة المنصة وتابع حالة الرد هنا
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition shrink-0"
            title="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-4 sm:px-5 pt-3 border-b border-slate-200 bg-white flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('new');
              setSubmittedTicket(null);
            }}
            className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition flex items-center gap-1.5 ${
              tab === 'new'
                ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>بلاغ تقني / اقتراح جديد</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('my_tickets')}
            className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition flex items-center gap-1.5 ${
              tab === 'my_tickets'
                ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>تذاكري والردود ({tickets.length})</span>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {tab === 'new' ? (
            submittedTicket ? (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-emerald-950">
                    تم استلام تذكرتك بنجاح
                  </h3>
                  <p className="text-xs text-emerald-800">
                    الرقم المرجعي:{' '}
                    <span className="font-mono font-bold bg-white px-2 py-0.5 rounded border border-emerald-200">
                      {submittedTicket.ticketNumber}
                    </span>
                  </p>
                  <p className="text-xs text-emerald-700">
                    ستظهر ردود المشرف العام والتحديثات مباشرة في تبويب «تذاكري والردود».
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('my_tickets');
                      setExpandedTicketId(submittedTicket.id);
                      setSubmittedTicket(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition"
                  >
                    عرض التذكرة والمتابعة
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmittedTicket(null)}
                    className="px-4 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-bold hover:bg-emerald-100 transition"
                  >
                    إرسال تذكرة أخرى
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {formError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Category Selection */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    تصنيف البلاغ أو المقترح
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((cat) => {
                      const info = FEEDBACK_CATEGORY_LABELS[cat];
                      const selected = category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategory(cat)}
                          className={`p-3 rounded-xl border text-right transition flex items-start gap-2.5 ${
                            selected
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-100'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="mt-0.5 shrink-0">{renderCategoryIcon(cat)}</div>
                          <div>
                            <div className="text-xs font-bold text-slate-900">{info.ar}</div>
                            <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                              {info.hintAr}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Priority + Context Banner */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      درجة الأهمية
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(Object.keys(FEEDBACK_PRIORITY_LABELS) as FeedbackPriority[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPriority(p)}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold transition ${
                            priority === p
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {FEEDBACK_PRIORITY_LABELS[p].ar}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-center">
                    <span className="text-[10px] font-bold text-slate-500">
                      السياق الملتقط تلقائياً لمساعدتك:
                    </span>
                    <span className="text-[11px] font-bold text-slate-800 mt-0.5">
                      {capturedContext.activeView}
                      {capturedContext.buildingId ? ` • ${capturedContext.buildingId}` : ''}
                    </span>
                  </div>
                </div>

                {/* Title */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    عنوان مختصر
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={180}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: تعذر رفع صورة المرفق أو اقتراح إضافة فلتر جديد"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    التفاصيل الكاملة
                  </label>
                  <textarea
                    required
                    rows={4}
                    maxLength={4000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="اشرح ما حدث خطوة بخطوة، أو اكتب الفكرة التطويرية المقترحة بوضوح..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                  />
                </div>

                {/* Optional Screenshot */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-800">
                      لقطة شاشة توضيحية (اختياري)
                    </label>
                    {screenshotDataUrl && (
                      <button
                        type="button"
                        onClick={() => setScreenshotDataUrl(undefined)}
                        className="text-[11px] text-rose-600 hover:text-rose-700 font-bold flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إزالة الصورة</span>
                      </button>
                    )}
                  </div>

                  {screenshotDataUrl ? (
                    <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 max-w-xs">
                      <img
                        src={screenshotDataUrl}
                        alt="لقطة شاشة البلاغ"
                        className="w-full h-36 object-cover cursor-pointer"
                        onClick={() => setPreviewSrc(screenshotDataUrl)}
                      />
                      <button
                        type="button"
                        onClick={() => setPreviewSrc(screenshotDataUrl)}
                        className="absolute bottom-2 right-2 bg-black/70 text-white p-1.5 rounded-lg text-[10px]"
                        title="تكبير"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <label className="flex items-center justify-center gap-2 p-3.5 rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/40 text-xs font-bold text-slate-600 cursor-pointer transition">
                      {isCompressingImage ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                          <span>جاري ضغط الصورة تلقائياً...</span>
                        </>
                      ) : (
                        <>
                          <Camera className="w-4 h-4 text-blue-600" />
                          <span>إرفاق صورة أو لقطة شاشة (تُضغط تلقائياً)</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleScreenshotChange}
                        className="hidden"
                        disabled={isCompressingImage}
                      />
                    </label>
                  )}
                </div>

                {/* Submit Bar */}
                <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-100">
                  <span className="text-[11px] text-slate-500">
                    المُرسل: <strong className="text-slate-700">{submittedByName}</strong>
                  </span>
                  <button
                    type="submit"
                    disabled={isSubmitting || isCompressingImage}
                    className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition flex items-center gap-2"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>إرسال التذكرة الآن</span>
                  </button>
                </div>
              </form>
            )
          ) : isLoadingTickets ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 font-bold">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>جاري تحميل التذاكر السابقة...</span>
            </div>
          ) : tickets.length === 0 ? (
            <div className="py-10 text-center space-y-2 text-slate-500">
              <MessageCircle className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-xs font-bold text-slate-700">لا توجد تذاكر مرسلة حتى الآن</p>
              <p className="text-[11px]">
                يمكنك إرسال أي مشكلة تقنية أو اقتراح تطويري من التبويب الأول.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.map((t) => {
                const catMeta = FEEDBACK_CATEGORY_LABELS[t.category];
                const statusMeta = FEEDBACK_STATUS_LABELS[t.status];
                const isExpanded = expandedTicketId === t.id;
                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border transition overflow-hidden ${
                      t.hasUnreadAdminReply
                        ? 'border-blue-400 bg-blue-50/30'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleExpandTicket(t)}
                      className="w-full p-3.5 text-right flex flex-col gap-2 hover:bg-slate-50/70 transition"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-slate-500">
                            {t.ticketNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${catMeta.badgeClass}`}
                          >
                            {catMeta.ar}
                          </span>
                          {t.hasUnreadAdminReply && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                              رد جديد من المشرف
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.ar}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900">{t.title}</h4>
                        <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1 shrink-0">
                          <Clock className="w-3 h-3" />
                          {formatStandardDate(t.createdAt)}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-3.5 pb-4 pt-2 border-t border-slate-100 space-y-3 bg-slate-50/50">
                        <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {t.description}
                        </p>

                        {t.screenshotDataUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewSrc(t.screenshotDataUrl!)}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-blue-700"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>عرض لقطة الشاشة المرفقة</span>
                          </button>
                        )}

                        {/* Conversation Thread */}
                        {(t.replies.length > 0 || t.adminReply) && (
                          <div className="space-y-2 pt-2 border-t border-slate-200/70">
                            <span className="text-[11px] font-bold text-slate-600 block">
                              سجل الردود والمتابعة:
                            </span>
                            {t.replies.map((rep) => {
                              const isAdm = rep.senderRole === 'admin';
                              return (
                                <div
                                  key={rep.id}
                                  className={`p-2.5 rounded-xl border text-xs ${
                                    isAdm
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                      : 'bg-white border-slate-200 text-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[10px] mb-1">
                                    <span className="font-bold">
                                      {isAdm ? 'رد المشرف العام' : rep.senderName}
                                    </span>
                                    <span className="font-mono text-slate-400">
                                      {formatStandardDate(rep.timestamp)}
                                    </span>
                                  </div>
                                  <p className="whitespace-pre-wrap">{rep.message}</p>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Follow-up Reply Input */}
                        {t.status !== 'closed' && (
                          <div className="flex gap-2 pt-1">
                            <input
                              type="text"
                              value={replyDraftById[t.id] || ''}
                              onChange={(e) =>
                                setReplyDraftById((prev) => ({ ...prev, [t.id]: e.target.value }))
                              }
                              placeholder="أضف تعليقاً أو توضيحاً إضافياً..."
                              className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                            <button
                              type="button"
                              disabled={
                                sendingReplyId === t.id || !(replyDraftById[t.id] || '').trim()
                              }
                              onClick={() => handleSendReply(t)}
                              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold transition flex items-center gap-1.5"
                            >
                              {sendingReplyId === t.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              <span>إرسال</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {previewSrc && (
        <ImageViewerModal
          src={previewSrc}
          title="لقطة شاشة البلاغ"
          onClose={() => setPreviewSrc(null)}
        />
      )}
    </div>
  );
};
