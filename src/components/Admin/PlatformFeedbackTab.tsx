// ============================================================================
// تبويب إدارة البلاغات التقنية والمقترحات في لوحة المشرف العام
// يتيح مراجعة تذاكر الرواد والصيانة، تصفية الحالات، معاينة لقطات الشاشة،
// والرد المباشر وتغيير الحالة فورياً عبر Supabase Realtime
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  FeedbackCategory,
  FeedbackStatus,
  PlatformFeedbackTicket,
} from '../../types/hostel';
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_PRIORITY_LABELS,
  FEEDBACK_STATUS_LABELS,
  SUBMITTER_ROLE_LABELS,
  deleteFeedbackTicket,
  markFeedbackReadByViewer,
  updateFeedbackWorkflow,
} from '../../services/feedbackService';
import { formatStandardDate } from '../../utils/imageCompressor';
import { ImageViewerModal } from '../Common/ImageViewerModal';
import {
  Bug,
  Camera,
  CheckCircle2,
  Clock,
  Filter,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react';

interface PlatformFeedbackTabProps {
  tickets: PlatformFeedbackTicket[];
  isLoading: boolean;
  onRefresh: () => void;
  onTicketUpdated: (updated: PlatformFeedbackTicket) => void;
  onTicketDeleted: (deletedId: string) => void;
}

export const PlatformFeedbackTab: React.FC<PlatformFeedbackTabProps> = ({
  tickets,
  isLoading,
  onRefresh,
  onTicketUpdated,
  onTicketDeleted,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | PlatformFeedbackTicket['submittedByRole']>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [nextStatus, setNextStatus] = useState<FeedbackStatus>('in_review');
  const [isSaving, setIsSaving] = useState(false);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  const summary = useMemo(() => {
    return {
      total: tickets.length,
      unread: tickets.filter((t) => t.hasUnreadUserReply || t.status === 'new').length,
      newCount: tickets.filter((t) => t.status === 'new').length,
      inReview: tickets.filter((t) => t.status === 'in_review').length,
      planned: tickets.filter((t) => t.status === 'planned').length,
      resolved: tickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length,
    };
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (roleFilter !== 'all' && t.submittedByRole !== roleFilter) return false;
      if (q) {
        const hay = `${t.ticketNumber} ${t.title} ${t.description} ${t.submittedByName} ${
          t.buildingId || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, statusFilter, categoryFilter, roleFilter, searchQuery]);

  const selectedTicket = useMemo(
    () =>
      filteredTickets.find((t) => t.id === selectedId) ||
      tickets.find((t) => t.id === selectedId) ||
      filteredTickets[0] ||
      null,
    [filteredTickets, tickets, selectedId]
  );

  const handleSelectTicket = async (t: PlatformFeedbackTicket) => {
    setSelectedId(t.id);
    setNextStatus(t.status);
    setReplyText('');
    if (t.hasUnreadUserReply) {
      await markFeedbackReadByViewer(t, true);
      onTicketUpdated({ ...t, hasUnreadUserReply: false });
    }
  };

  const handleSaveUpdate = async () => {
    if (!selectedTicket) return;
    setIsSaving(true);
    try {
      const res = await updateFeedbackWorkflow(selectedTicket, {
        status: nextStatus,
        adminReply: replyText,
        adminName: 'المشرف العام',
      });
      if (res.success && res.ticket) {
        onTicketUpdated(res.ticket);
        setReplyText('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (ticketId: string) => {
    if (!window.confirm('هل تريد حذف هذه التذكرة نهائياً من السجل؟')) return;
    setIsDeletingId(ticketId);
    try {
      const res = await deleteFeedbackTicket(ticketId);
      if (res.success) {
        onTicketDeleted(ticketId);
        if (selectedId === ticketId) setSelectedId(null);
      }
    } finally {
      setIsDeletingId(null);
    }
  };

  const renderCategoryIcon = (cat: FeedbackCategory) => {
    if (cat === 'technical_bug') return <Bug className="w-3.5 h-3.5 text-rose-600" />;
    if (cat === 'suggestion') return <Lightbulb className="w-3.5 h-3.5 text-blue-600" />;
    if (cat === 'ui_ux') return <Sparkles className="w-3.5 h-3.5 text-violet-600" />;
    return <Settings2 className="w-3.5 h-3.5 text-amber-600" />;
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
          <span className="text-[11px] font-bold text-slate-500 block">إجمالي التذاكر</span>
          <span className="text-xl font-black font-mono text-slate-900">{summary.total}</span>
        </div>
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5">
          <span className="text-[11px] font-bold text-blue-800 block">جديد / بانتظار الرد</span>
          <span className="text-xl font-black font-mono text-blue-700">{summary.newCount}</span>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5">
          <span className="text-[11px] font-bold text-amber-800 block">قيد المراجعة</span>
          <span className="text-xl font-black font-mono text-amber-700">{summary.inReview}</span>
        </div>
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-3.5">
          <span className="text-[11px] font-bold text-indigo-800 block">معتمد للتنفيذ</span>
          <span className="text-xl font-black font-mono text-indigo-700">{summary.planned}</span>
        </div>
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5">
          <span className="text-[11px] font-bold text-emerald-800 block">تمت المعالجة</span>
          <span className="text-xl font-black font-mono text-emerald-700">{summary.resolved}</span>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث برقم التذكرة أو العنوان أو المبنى..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
          >
            <option value="all">كل التصنيفات</option>
            {(Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {FEEDBACK_CATEGORY_LABELS[cat].ar}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
          >
            <option value="all">كل الحالات</option>
            {(Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[]).map((st) => (
              <option key={st} value={st}>
                {FEEDBACK_STATUS_LABELS[st].ar}
              </option>
            ))}
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
          >
            <option value="all">كل الأدوار</option>
            <option value="leader">رواد المباني</option>
            <option value="maintenance">فريق الصيانة</option>
            <option value="cleaning">النظافة والآفات</option>
            <option value="viewer">متابعو المؤشرات</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {/* Master-Detail View */}
      {filteredTickets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2 text-slate-500">
          <Filter className="w-8 h-8 mx-auto text-slate-300" />
          <p className="text-xs font-bold text-slate-700">
            لا توجد تذاكر مطابقة لمعايير التصفية الحالية
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Ticket List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 max-h-[650px] overflow-y-auto">
            {filteredTickets.map((t) => {
              const active = selectedTicket?.id === t.id;
              const stMeta = FEEDBACK_STATUS_LABELS[t.status];
              const prMeta = FEEDBACK_PRIORITY_LABELS[t.priority];
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTicket(t)}
                  className={`w-full p-3.5 text-right transition flex flex-col gap-1.5 ${
                    active ? 'bg-blue-50/70 border-r-4 border-r-blue-600' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {renderCategoryIcon(t.category)}
                      <span className="font-mono text-[11px] font-bold text-slate-500">
                        {t.ticketNumber}
                      </span>
                      {(t.hasUnreadUserReply || t.status === 'new') && (
                        <span className="w-2 h-2 rounded-full bg-rose-600" />
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${stMeta.badgeClass}`}
                    >
                      {stMeta.ar}
                    </span>
                  </div>

                  <div className="text-xs font-bold text-slate-900 line-clamp-1">{t.title}</div>

                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                    <span>
                      {SUBMITTER_ROLE_LABELS[t.submittedByRole]}
                      {t.buildingId ? ` (${t.buildingId})` : ''} • {t.submittedByName}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border font-bold ${prMeta.badgeClass}`}
                    >
                      {prMeta.ar}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail & Action Panel */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4">
            {selectedTicket ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-500">
                        {selectedTicket.ticketNumber}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${
                          FEEDBACK_CATEGORY_LABELS[selectedTicket.category].badgeClass
                        }`}
                      >
                        {FEEDBACK_CATEGORY_LABELS[selectedTicket.category].ar}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${
                          FEEDBACK_PRIORITY_LABELS[selectedTicket.priority].badgeClass
                        }`}
                      >
                        الأهمية: {FEEDBACK_PRIORITY_LABELS[selectedTicket.priority].ar}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{selectedTicket.title}</h3>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span>
                        المرسل: <strong className="text-slate-800">{selectedTicket.submittedByName}</strong> (
                        {SUBMITTER_ROLE_LABELS[selectedTicket.submittedByRole]}
                        {selectedTicket.buildingId ? ` - ${selectedTicket.buildingId}` : ''})
                      </span>
                      <span className="font-mono flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatStandardDate(selectedTicket.createdAt)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDelete(selectedTicket.id)}
                    disabled={isDeletingId === selectedTicket.id}
                    className="p-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 transition"
                    title="حذف التذكرة"
                  >
                    {isDeletingId === selectedTicket.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {/* Description */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {selectedTicket.description}
                </div>

                {/* Auto-Captured Page Context */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-400 block">الشاشة وقت الإرسال:</span>
                    <span className="font-bold text-slate-800">
                      {selectedTicket.pageContext?.activeView || 'غير محدد'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">المبنى النشط:</span>
                    <span className="font-bold font-mono text-slate-800">
                      {selectedTicket.pageContext?.buildingId || selectedTicket.buildingId || 'الكل'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">أبعاد الشاشة:</span>
                    <span className="font-bold font-mono text-slate-800">
                      {selectedTicket.pageContext?.viewport || 'غير متوفر'}
                    </span>
                  </div>
                </div>

                {/* Attached Screenshot */}
                {selectedTicket.screenshotDataUrl && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      لقطة الشاشة المرفقة:
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewSrc(selectedTicket.screenshotDataUrl!)}
                      className="group relative rounded-xl overflow-hidden border border-slate-200 max-w-sm block"
                    >
                      <img
                        src={selectedTicket.screenshotDataUrl}
                        alt={selectedTicket.ticketNumber}
                        className="w-full h-44 object-cover group-hover:scale-105 transition"
                      />
                      <span className="absolute bottom-2 right-2 bg-black/75 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1">
                        <Camera className="w-3 h-3" />
                        تكبير الصورة
                      </span>
                    </button>
                  </div>
                )}

                {/* Replies Thread */}
                {selectedTicket.replies.length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
                      <span>سجل المحادثة والردود</span>
                    </span>
                    <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                      {selectedTicket.replies.map((rep) => {
                        const isAdm = rep.senderRole === 'admin';
                        return (
                          <div
                            key={rep.id}
                            className={`p-3 rounded-xl border text-xs ${
                              isAdm
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                : 'bg-slate-50 border-slate-200 text-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[10px] mb-1">
                              <span className="font-bold">{rep.senderName}</span>
                              <span className="font-mono text-slate-400">
                                {formatStandardDate(rep.timestamp)}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap">{rep.message}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Admin Workflow Controls */}
                <div className="border-t border-slate-200 pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">تحديث الحالة وإرسال رد:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setNextStatus(st)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                            nextStatus === st
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {FEEDBACK_STATUS_LABELS[st].ar}
                        </button>
                      ))}
                    </div>
                  </div>

                  <textarea
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="اكتب رد المشرف أو توضيح الحل للمستخدم (اختياري عند تغيير الحالة فقط)..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleSaveUpdate}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition flex items-center gap-2 shadow-sm"
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : replyText.trim() ? (
                        <Send className="w-4 h-4" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>
                        {replyText.trim() ? 'حفظ الحالة وإرسال الرد' : 'حفظ الحالة المحددة'}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {previewSrc && (
        <ImageViewerModal
          src={previewSrc}
          title="لقطة شاشة التذكرة"
          onClose={() => setPreviewSrc(null)}
        />
      )}
    </div>
  );
};
