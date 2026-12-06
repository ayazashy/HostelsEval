// ============================================================================
// بوابة التقييم الإلزامي لرواد المباني بعد إغلاق البلاغ (منع الإغلاق الصوري)
// تلزم رائد المبنى بتقييم البلاغات المغلقة من الصيانة قبل فتح أي بلاغ جديد
// ============================================================================

import React, { useState, useEffect } from 'react';
import { FixtureEvaluation, FacilityMediaVaultDoc } from '../../types/hostel';
import {
  evaluateClosedTicket,
  fetchFacilityMediaOnDemand,
  appendFacilityChatMessage,
} from '../../services/firestoreService';
import { sanitizeSafeHttpUrl } from '../../utils/urlSanitizer';
import { compressAndWatermarkImage, formatStandardDate } from '../../utils/imageCompressor';
import {
  DEFECT_TAGS,
  getZoneNameAr,
  KSU_SERVICE_EVALUATION_URL,
  resolveFixtureDisplayName,
} from '../../config/facilityTemplates';
import {
  getLeaderAutoDownloadImages,
  setLeaderAutoDownloadImages,
} from '../../utils/sessionStore';
import { ImageViewerModal, MediaGalleryEntry } from '../Common/ImageViewerModal';
import { OnDemandPhotoSlot } from '../Common/OnDemandPhotoSlot';
import {
  Star,
  CheckCircle2,
  XCircle,
  Camera,
  ShieldAlert,
  Wrench,
  Trash2,
  ExternalLink,
  Copy,
  Check,
  X,
  MessageSquare,
  Send,
  Clock,
  DownloadCloud,
  Layers,
} from 'lucide-react';

interface EvaluationGateModalProps {
  buildingId: string;
  pendingTickets: FixtureEvaluation[];
  leaderName: string;
  initialTicketId?: string;
  onEvaluated: () => void;
  onClose?: () => void;
}

export const EvaluationGateModal: React.FC<EvaluationGateModalProps> = ({
  buildingId,
  pendingTickets,
  leaderName,
  initialTicketId,
  onEvaluated,
  onClose,
}) => {
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    if (initialTicketId) {
      const idx = pendingTickets.findIndex((t) => t.id === initialTicketId);
      if (idx >= 0) return idx;
    }
    return 0;
  });

  useEffect(() => {
    if (initialTicketId) {
      const idx = pendingTickets.findIndex((t) => t.id === initialTicketId);
      if (idx >= 0) {
        setCurrentIndex(idx);
      }
    }
  }, [initialTicketId, pendingTickets]);

  const safeIndex = Math.min(currentIndex, Math.max(0, pendingTickets.length - 1));
  const currentItem = pendingTickets[safeIndex] || pendingTickets[0];
  const currentFacilityInfo = currentItem ? resolveFixtureDisplayName(currentItem) : { nameAr: 'مرفق', code: 'GEN' };

  // Conversation History ("سجل المحادثة") State
  const [showHistoryRecords, setShowHistoryRecords] = useState<boolean>(false);
  const [chatReplyText, setChatReplyText] = useState<string>('');
  const [isSendingReply, setIsSendingReply] = useState<boolean>(false);
  const [localHistoryExtra, setLocalHistoryExtra] = useState<NonNullable<FixtureEvaluation['history']>>([]);

  // Auto-Download Images Setting for Building Leader
  const [autoDownloadImages, setAutoDownloadImages] = useState<boolean>(() =>
    getLeaderAutoDownloadImages()
  );
  const [autoVault, setAutoVault] = useState<FacilityMediaVaultDoc | null>(null);
  const [isAutoLoadingVault, setIsAutoLoadingVault] = useState<boolean>(false);
  const [historyPreviewGallery, setHistoryPreviewGallery] = useState<{
    items: MediaGalleryEntry[];
    initialIndex: number;
    title: string;
  } | null>(null);

  useEffect(() => {
    const syncSetting = (e: Event) => {
      const customEv = e as CustomEvent<boolean>;
      if (typeof customEv.detail === 'boolean') {
        setAutoDownloadImages(customEv.detail);
      } else {
        setAutoDownloadImages(getLeaderAutoDownloadImages());
      }
    };
    window.addEventListener('hostels_auto_download_images_changed', syncSetting);
    return () => window.removeEventListener('hostels_auto_download_images_changed', syncSetting);
  }, []);

  useEffect(() => {
    setLocalHistoryExtra([]);
    setAutoVault(null);
  }, [currentItem?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!autoDownloadImages || !currentItem?.id) return;
    const hasAnyMedia =
      currentItem.hasPhoto ||
      (currentItem.mediaCount || 0) > 0 ||
      !!currentItem.photoBase64 ||
      !!currentItem.maintenanceTicket?.hasClosurePhoto ||
      !!currentItem.maintenanceTicket?.closurePhotoBase64 ||
      !!currentItem.maintenanceTicket?.hasMaximoAttachment ||
      !!currentItem.maintenanceTicket?.maximoAttachmentBase64;
    if (!hasAnyMedia) return;

    setIsAutoLoadingVault(true);
    fetchFacilityMediaOnDemand(currentItem.id)
      .then((vault) => {
        if (!cancelled && vault) {
          setAutoVault(vault);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsAutoLoadingVault(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [autoDownloadImages, currentItem?.id]);

  const handleToggleAutoDownload = (checked: boolean) => {
    setAutoDownloadImages(checked);
    setLeaderAutoDownloadImages(checked);
  };

  // Synthesize chronological conversation & history records for "سجل المحادثة"
  const conversationRecords = React.useMemo(() => {
    if (!currentItem) return [];
    const baseHistory = Array.isArray(currentItem.history) ? [...currentItem.history] : [];
    // Ensure initial inspection report / note is always visible even if history array wasn't populated
    const hasInitialReport = baseHistory.some(
      (h) => h.action === 'inspection' || (currentItem.notes && h.notes === currentItem.notes)
    );
    if (!hasInitialReport && (currentItem.notes || (currentItem.defects && currentItem.defects.length > 0))) {
      baseHistory.unshift({
        id: `init_${currentItem.id}`,
        timestamp: currentItem.updatedAt || new Date().toISOString(),
        actorName: currentItem.inspectorName || 'قائد المبنى',
        actorRole: 'leader',
        action: 'inspection',
        status: currentItem.status,
        notes: currentItem.notes || 'بلاغ فحص مرفق',
        defects: currentItem.defects,
        hasMedia: currentItem.hasPhoto || (currentItem.mediaCount || 0) > 0,
      });
    }
    // Ensure maintenance closure record is visible in conversation history
    const ticket = currentItem.maintenanceTicket;
    if (ticket?.closedAt) {
      const hasClosureEntry = baseHistory.some(
        (h) =>
          h.action === 'maintenance_closed' ||
          (ticket.closureNotes && h.notes?.includes(ticket.closureNotes))
      );
      if (!hasClosureEntry) {
        baseHistory.push({
          id: `closed_${currentItem.id}`,
          timestamp: ticket.closedAt,
          actorName: ticket.closedBy || 'فريق الصيانة / النظافة',
          actorRole: ticket.department === 'cleaning' ? 'cleaning' : 'maintenance',
          action: 'maintenance_closed',
          status: currentItem.status,
          notes: ticket.closureNotes
            ? `إفادة الإنجاز: ${ticket.closureNotes}`
            : 'تم إنجاز البلاغ وإرساله لاعتماد قائد المبنى',
          hasMedia: !!ticket.hasClosurePhoto || !!ticket.closurePhotoBase64,
        });
      }
    }
    return [...baseHistory, ...localHistoryExtra].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
  }, [currentItem, localHistoryExtra]);

  const handleSendHistoryChat = async () => {
    if (!currentItem || !chatReplyText.trim() || isSendingReply) return;
    setIsSendingReply(true);
    try {
      const msgText = chatReplyText.trim();
      await appendFacilityChatMessage(currentItem, {
        actorName: leaderName || 'قائد المبنى',
        actorRole: 'leader',
        message: msgText,
      });
      setLocalHistoryExtra((prev) => [
        ...prev,
        {
          id: `chat_${Date.now()}`,
          timestamp: new Date().toISOString(),
          actorName: leaderName || 'قائد المبنى',
          actorRole: 'leader',
          action: 'chat_message',
          status: currentItem.status,
          notes: msgText,
        },
      ]);
      setChatReplyText('');
    } finally {
      setIsSendingReply(false);
    }
  };

  const handlePreviewAutoVaultGallery = async (target: 'before' | 'after' | 'maximo', beforeIdx = 0) => {
    if (!currentItem) return;
    let vault = autoVault;
    if (!vault) {
      setIsAutoLoadingVault(true);
      try {
        vault = await fetchFacilityMediaOnDemand(currentItem.id);
        if (vault) setAutoVault(vault);
      } finally {
        setIsAutoLoadingVault(false);
      }
    }
    const entries: MediaGalleryEntry[] = [];
    const beforeUrls: string[] = [];
    if (vault?.media && vault.media.length > 0) {
      vault.media.forEach((m) => {
        if (m.url) beforeUrls.push(m.url);
      });
    } else if (vault?.photoBase64) {
      beforeUrls.push(vault.photoBase64);
    } else if (currentItem.photoBase64) {
      beforeUrls.push(currentItem.photoBase64);
    }
    beforeUrls.forEach((url, idx) => {
      entries.push({
        url,
        type: 'image',
        label: `صورة البلاغ قبل الإصلاح (${idx + 1})`,
      });
    });
    const afterIndexInGallery = entries.length;
    const afterUrl = vault?.closurePhotoBase64 || currentItem.maintenanceTicket?.closurePhotoBase64;
    if (afterUrl) {
      entries.push({
        url: afterUrl,
        type: 'image',
        label: 'صورة ما بعد الإصلاح',
      });
    }
    const maximoIndexInGallery = entries.length;
    const maximoUrl =
      vault?.maximoAttachmentBase64 || currentItem.maintenanceTicket?.maximoAttachmentBase64;
    if (maximoUrl) {
      entries.push({
        url: maximoUrl,
        type: 'image',
        label: 'صورة تذكرة ماكسيمو',
      });
    }
    if (entries.length === 0) return;
    let initialIdx = 0;
    if (target === 'before') {
      initialIdx = Math.min(beforeIdx, Math.max(0, beforeUrls.length - 1));
    } else if (target === 'after' && afterUrl) {
      initialIdx = afterIndexInGallery;
    } else if (target === 'maximo' && maximoUrl) {
      initialIdx = maximoIndexInGallery;
    }
    setHistoryPreviewGallery({
      items: entries,
      initialIndex: initialIdx,
      title: `${currentFacilityInfo.nameAr} (#${currentItem.fixtureIndex})`,
    });
  };

  const [isFixed, setIsFixed] = useState<boolean | null>(true);
  const [rating, setRating] = useState<number>(5);
  const [feedback, setFeedback] = useState<string>('');
  const [photoBase64, setPhotoBase64] = useState<string | undefined>(undefined);
  const [ksuConfirmed, setKsuConfirmed] = useState<boolean>(false);
  const [copiedMaximo, setCopiedMaximo] = useState<boolean>(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewGallery, setPreviewGallery] = useState<{
    items: MediaGalleryEntry[];
    initialIndex: number;
    title: string;
  } | null>(null);
  const [loadedVaults, setLoadedVaults] = useState<Record<string, FacilityMediaVaultDoc>>({});
  const [loadingTarget, setLoadingTarget] = useState<string | null>(null);

  if (!currentItem) return null;

  const ticket = currentItem.maintenanceTicket;
  const loadedVault = loadedVaults[currentItem.id];

  const handleLoadAndPreviewGateMedia = async (
    target: 'maximo' | 'after' | 'before',
    beforeIndex: number = 0
  ) => {
    setLoadingTarget(`${target}_${beforeIndex}`);
    try {
      let vault: FacilityMediaVaultDoc | null = loadedVaults[currentItem.id] || null;
      if (!vault) {
        vault = await fetchFacilityMediaOnDemand(currentItem.id);
        if (vault) {
          setLoadedVaults((prev) => ({ ...prev, [currentItem.id]: vault! }));
        }
      }
      if (!vault) return;

      if (target === 'maximo') {
        const maxUrl = vault.maximoAttachmentBase64 || ticket?.maximoAttachmentBase64;
        const maxType = vault.maximoAttachmentType || ticket?.maximoAttachmentType;
        const maxName =
          vault.maximoAttachmentName ||
          ticket?.maximoAttachmentName ||
          `Maximo_${ticket?.maximoNumber || currentItem.id}.pdf`;
        if (maxUrl && (maxType === 'pdf' || maxUrl.startsWith('data:application/pdf'))) {
          const a = document.createElement('a');
          a.href = maxUrl;
          a.download = maxName;
          a.click();
          return;
        }
      }

      const entries: MediaGalleryEntry[] = [];
      const baseMedia =
        vault.media && vault.media.length > 0
          ? vault.media
          : vault.photoBase64
          ? [
              {
                id: 'p0',
                type: 'image' as const,
                url: vault.photoBase64,
                capturedAt: vault.updatedAt,
              },
            ]
          : [];
      baseMedia.forEach((m, idx) => {
        if (m?.url) {
          entries.push({
            url: m.url,
            type: m.type || 'image',
            name: m.name,
            label: baseMedia.length > 1 ? `صورة العطل قبل الإصلاح (#${idx + 1})` : 'صورة العطل قبل الإصلاح',
          });
        }
      });

      const beforeLen = entries.length;
      let afterIdx = -1;
      let maxIdx = -1;

      const afterUrl = vault.closurePhotoBase64 || ticket?.closurePhotoBase64;
      if (afterUrl) {
        afterIdx = entries.length;
        entries.push({ url: afterUrl, type: 'image', label: 'صورة الصيانة بعد الإصلاح' });
      }

      const maxUrl = vault.maximoAttachmentBase64 || ticket?.maximoAttachmentBase64;
      const maxType = vault.maximoAttachmentType || ticket?.maximoAttachmentType;
      if (maxUrl && maxType !== 'pdf' && !maxUrl.startsWith('data:application/pdf')) {
        maxIdx = entries.length;
        entries.push({ url: maxUrl, type: 'image', label: 'مرفق مستند ماكسمو' });
      }

      if (entries.length === 0) return;

      let idxToOpen = 0;
      if (target === 'before') {
        idxToOpen = Math.max(0, Math.min(beforeIndex, Math.max(0, beforeLen - 1)));
      } else if (target === 'after' && afterIdx >= 0) {
        idxToOpen = afterIdx;
      } else if (target === 'maximo' && maxIdx >= 0) {
        idxToOpen = maxIdx;
      }

      setPreviewGallery({
        items: entries,
        initialIndex: idxToOpen,
        title: `شواهد البلاغ (${currentItem.id})`,
      });
    } finally {
      setLoadingTarget(null);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressing(true);
    try {
      const res = await compressAndWatermarkImage(file, {
        fixtureId: currentItem.id,
        inspectorName: leaderName,
      });
      setPhotoBase64(res.base64);
    } catch (err: any) {
      alert(err?.message || 'تعذر ضغط الصورة المرفقة');
    } finally {
      setIsCompressing(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFixed === null) return;

    if (!isFixed && !feedback.trim()) {
      alert('يرجى كتابة سبب رفض الإغلاق (مثال: التسريب ما زال مستمراً) لإعادة فتح البلاغ للصيانة.');
      return;
    }

    if (isFixed && !ksuConfirmed) {
      alert('يرجى رفع تقييم الخدمة عبر رابط نماذج الجامعة أولاً ثم وضع علامة تأكيد التقييم.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await evaluateClosedTicket(currentItem, {
        isFixed,
        rating: isFixed ? rating : Math.min(rating, 2),
        feedback,
        photoBase64,
        leaderName,
        ksuEvaluationConfirmed: isFixed ? ksuConfirmed : false,
      });

      if (!res.success) {
        alert(
          res.cloudError ||
            'تعذر حفظ اعتماد البلاغ. يرجى التحقق من تسجيل الدخول والمحاولة مجدداً.'
        );
        return;
      }

      if (!res.cloudSynced) {
        alert(
          `تعذر إرسال الاعتماد إلى السحابة (${
            res.cloudError || 'خطأ اتصال'
          }). يرجى التأكد من الاتصال بالإنترنت وإعادة المحاولة حتى يظهر الاعتماد لقسم الصيانة.`
        );
        return;
      }

      // Reset form for next pending ticket if any
      setFeedback('');
      setPhotoBase64(undefined);
      setKsuConfirmed(false);
      setRating(5);
      setIsFixed(true);
      setCurrentIndex(0);
      onEvaluated();
      if (pendingTickets.length <= 1) {
        onClose?.();
      }
    } catch {
      alert('حدث خطأ أثناء حفظ تقييم الخدمة');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Top Banner */}
        <div className="bg-purple-700 text-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-sm font-bold">
                اعتماد وتقييم إغلاق البلاغ ({buildingId})
              </h3>
              <p className="text-[11px] text-purple-100">
                متبقي {pendingTickets.length} بلاغ بانتظار التقييم
              </p>
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              title="معاينة فقط"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto flex-1 flex flex-col gap-4 text-xs">
          {/* Ticket Selector & Leader Controls Bar (Choose Ticket + Auto-Download Images + Conversation Record) */}
          <div className="bg-slate-100 border border-slate-200 rounded-2xl p-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowHistoryRecords((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 border ${
                    showHistoryRecords
                      ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                      : 'bg-white text-blue-800 border-blue-300 hover:bg-blue-50'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>سجل المحادثة ({conversationRecords.length})</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-800 cursor-pointer select-none hover:border-blue-400 transition">
                  <input
                    type="checkbox"
                    checked={autoDownloadImages}
                    onChange={(e) => handleToggleAutoDownload(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
                  />
                  <DownloadCloud className="w-3.5 h-3.5 text-blue-600" />
                  <span>تحميل الصور تلقائياً</span>
                </label>
              </div>

              <span className="text-[11px] font-bold text-slate-600">
                بلاغ {safeIndex + 1} من {pendingTickets.length}
              </span>
            </div>

            {pendingTickets.length > 1 && (
              <div className="flex flex-col gap-1.5 pt-1 border-t border-slate-200">
                <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600">
                  <Layers className="w-3.5 h-3.5 text-purple-700" />
                  <span>اختر البلاغ المراد معاينته واعتماده:</span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-0.5">
                  {pendingTickets.map((item, idx) => {
                    const fac = resolveFixtureDisplayName(item);
                    const isSelected = idx === safeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setCurrentIndex(idx)}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 border text-right ${
                          isSelected
                            ? 'bg-purple-700 text-white border-purple-700 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-purple-400 hover:bg-purple-50/40'
                        }`}
                      >
                        <span>
                          الدور {item.floor} • {getZoneNameAr(item.wingId, false)}
                        </span>
                        <span className={isSelected ? 'text-purple-200' : 'text-slate-400'}>|</span>
                        <span>
                          {fac.nameAr} (#{item.fixtureIndex})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Ticket Summary Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold">
                  {currentItem.buildingId} • الدور {currentItem.floor} • {getZoneNameAr(currentItem.wingId, false)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-blue-700 text-white font-bold">
                  {currentFacilityInfo.nameAr} (#{currentItem.fixtureIndex})
                </span>
                <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                  {currentItem.id}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ticket?.maximoNumber && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(ticket.maximoNumber!);
                      setCopiedMaximo(true);
                      setTimeout(() => setCopiedMaximo(false), 2000);
                    }}
                    className="font-mono font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 px-2.5 py-1 rounded-lg border border-emerald-300 inline-flex items-center gap-1.5 transition"
                    title="نسخ رقم بلاغ ماكسمو"
                  >
                    <span>بلاغ ماكسمو #{ticket.maximoNumber}</span>
                    {copiedMaximo ? (
                      <Check className="w-3 h-3 text-emerald-700" />
                    ) : (
                      <Copy className="w-3 h-3 text-emerald-700" />
                    )}
                  </button>
                )}

                {sanitizeSafeHttpUrl(ticket?.maximoUrl) && (
                  <a
                    href={sanitizeSafeHttpUrl(ticket?.maximoUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold transition shadow-xs"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>رابط البلاغ في ماكسمو</span>
                  </a>
                )}
              </div>
            </div>

            {/* Defects that were reported */}
            {currentItem.defects && currentItem.defects.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-slate-500 font-bold ml-1">الأعطال المبلّغ عنها:</span>
                {currentItem.defects.map((d) => {
                  const tag = DEFECT_TAGS.find((t) => t.id === d);
                  return (
                    <span
                      key={d}
                      className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[11px]"
                    >
                      {tag ? tag.labelAr : d}
                    </span>
                  );
                })}
              </div>
            )}

            {/* Leader's Previous Note (What the Building Leader wrote previously) */}
            {currentItem.notes && (
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-2.5 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-blue-900">
                  <span>ملاحظة قائد المبنى السابقة:</span>
                  <span className="font-mono text-slate-500">
                    {formatStandardDate(currentItem.updatedAt, true)}
                  </span>
                </div>
                <p className="text-xs text-slate-800 font-bold leading-relaxed whitespace-pre-wrap">
                  {currentItem.notes}
                </p>
              </div>
            )}

            {/* Auto-Downloaded Images Strip (when "تحميل الصور تلقائياً" is enabled) */}
            {autoDownloadImages &&
              (currentItem.hasPhoto ||
                (currentItem.mediaCount || 0) > 0 ||
                !!currentItem.photoBase64 ||
                !!currentItem.maintenanceTicket?.hasClosurePhoto ||
                !!currentItem.maintenanceTicket?.closurePhotoBase64 ||
                !!currentItem.maintenanceTicket?.hasMaximoAttachment ||
                !!currentItem.maintenanceTicket?.maximoAttachmentBase64) && (
                <div className="bg-white border border-blue-200 rounded-xl p-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                      <DownloadCloud className="w-3.5 h-3.5 text-blue-600" />
                      <span>معاينة الصور التلقائية (قبل وبعد الإصلاح):</span>
                    </span>
                    {isAutoLoadingVault && (
                      <span className="text-[10px] font-bold text-blue-600">جاري التحميل...</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const beforeList: string[] = [];
                      if (autoVault?.media && autoVault.media.length > 0) {
                        autoVault.media.forEach((m) => {
                          if (m.url) beforeList.push(m.url);
                        });
                      } else if (autoVault?.photoBase64) {
                        beforeList.push(autoVault.photoBase64);
                      } else if (currentItem.photoBase64) {
                        beforeList.push(currentItem.photoBase64);
                      }
                      const count = Math.max(
                        beforeList.length,
                        currentItem.mediaCount || (currentItem.hasPhoto ? 1 : 0)
                      );
                      return Array.from({ length: count }).map((_, idx) => (
                        <OnDemandPhotoSlot
                          key={`auto_before_${idx}`}
                          loadedUrl={beforeList[idx]}
                          mediaType="image"
                          badgeLabel={count > 1 ? `قبل الإصلاح (${idx + 1})` : 'قبل الإصلاح'}
                          badgeTone="rose"
                          isLoading={isAutoLoadingVault && !beforeList[idx]}
                          onClick={() => handlePreviewAutoVaultGallery('before', idx)}
                          sizeClass="w-24 h-24"
                        />
                      ));
                    })()}
                    {(currentItem.maintenanceTicket?.hasClosurePhoto ||
                      !!currentItem.maintenanceTicket?.closurePhotoBase64 ||
                      !!autoVault?.closurePhotoBase64) && (
                      <OnDemandPhotoSlot
                        loadedUrl={
                          autoVault?.closurePhotoBase64 ||
                          currentItem.maintenanceTicket?.closurePhotoBase64
                        }
                        mediaType="image"
                        badgeLabel="بعد الإصلاح"
                        badgeTone="emerald"
                        isLoading={
                          isAutoLoadingVault &&
                          !(
                            autoVault?.closurePhotoBase64 ||
                            currentItem.maintenanceTicket?.closurePhotoBase64
                          )
                        }
                        onClick={() => handlePreviewAutoVaultGallery('after')}
                        sizeClass="w-24 h-24"
                      />
                    )}
                    {(currentItem.maintenanceTicket?.hasMaximoAttachment ||
                      !!currentItem.maintenanceTicket?.maximoAttachmentBase64 ||
                      !!autoVault?.maximoAttachmentBase64) && (
                      <OnDemandPhotoSlot
                        loadedUrl={
                          autoVault?.maximoAttachmentBase64 ||
                          currentItem.maintenanceTicket?.maximoAttachmentBase64
                        }
                        mediaType="image"
                        badgeLabel="تذكرة ماكسيمو"
                        badgeTone="blue"
                        isLoading={
                          isAutoLoadingVault &&
                          !(
                            autoVault?.maximoAttachmentBase64 ||
                            currentItem.maintenanceTicket?.maximoAttachmentBase64
                          )
                        }
                        onClick={() => handlePreviewAutoVaultGallery('maximo')}
                        sizeClass="w-24 h-24"
                      />
                    )}
                  </div>
                </div>
              )}

            {/* Expandable Conversation & History Panel ("سجل المحادثة") */}
            {showHistoryRecords && (
              <div className="bg-white border-2 border-blue-200 rounded-xl p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-blue-950">
                    <MessageSquare className="w-4 h-4 text-blue-700" />
                    <span>سجل المحادثة والملاحظات السابقة ({conversationRecords.length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHistoryRecords(false)}
                    className="text-slate-400 hover:text-slate-700 p-0.5"
                    title="إغلاق سجل المحادثة"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {conversationRecords.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-3">
                    لا توجد سجلات محادثة سابقة لهذا المرفق.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-0.5">
                    {conversationRecords.map((ev, idx) => {
                      const isLeaderMsg = ev.actorRole === 'leader' || ev.action === 'inspection';
                      const actionBadge =
                        ev.action === 'inspection'
                          ? 'بلاغ وملاحظة قائد المبنى'
                          : ev.action === 'maximo_registered'
                          ? 'تسجيل رقم ماكسيمو'
                          : ev.action === 'maintenance_closed'
                          ? 'إجراء فريق الصيانة / النظافة'
                          : ev.action === 'leader_rejected_reopened'
                          ? 'رفض إغلاق سابق من القائد'
                          : ev.action === 'chat_message'
                          ? 'رسالة محادثة'
                          : 'سجل متابعة';
                      return (
                        <div
                          key={`${ev.timestamp}_${idx}`}
                          className={`p-2.5 rounded-xl border text-xs flex flex-col gap-1 ${
                            isLeaderMsg
                              ? 'bg-blue-50/70 border-blue-200'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                  isLeaderMsg
                                    ? 'bg-blue-700 text-white'
                                    : 'bg-slate-800 text-white'
                                }`}
                              >
                                {actionBadge}
                              </span>
                              <span className="font-bold text-slate-900">{ev.actorName}</span>
                            </div>
                            <span className="font-mono text-[10px] text-slate-500 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatStandardDate(ev.timestamp, true)}
                            </span>
                          </div>
                          {ev.notes && (
                            <p className="text-slate-800 font-bold leading-relaxed whitespace-pre-wrap mt-0.5">
                              {ev.notes}
                            </p>
                          )}
                          {ev.defects && ev.defects.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {ev.defects.map((dId) => {
                                const tag = DEFECT_TAGS.find((t) => t.id === dId);
                                return (
                                  <span
                                    key={dId}
                                    className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold"
                                  >
                                    {tag ? tag.labelAr : dId}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Add Note / Message to Conversation Record */}
                <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                  <input
                    type="text"
                    value={chatReplyText}
                    onChange={(e) => setChatReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSendHistoryChat();
                      }
                    }}
                    placeholder="أضف ملاحظة أو رداً في سجل المحادثة..."
                    className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold focus:outline-none focus:border-blue-600 bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={handleSendHistoryChat}
                    disabled={!chatReplyText.trim() || isSendingReply}
                    className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold transition flex items-center gap-1 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>إرسال</span>
                  </button>
                </div>
              </div>
            )}

            {historyPreviewGallery && (
              <ImageViewerModal
                src={historyPreviewGallery.items[historyPreviewGallery.initialIndex]?.url || null}
                items={historyPreviewGallery.items}
                initialIndex={historyPreviewGallery.initialIndex}
                title={historyPreviewGallery.title}
                onClose={() => setHistoryPreviewGallery(null)}
              />
            )}

            {/* Maintenance Closure Report */}
            <div className="bg-white border border-purple-200 rounded-xl p-3 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] text-purple-900 font-bold">
                <span className="flex items-center gap-1">
                  <Wrench className="w-3.5 h-3.5 text-purple-600" />
                  <span>إفادة الصيانة عند الإغلاق ({ticket?.closedBy || 'فريق الصيانة'}):</span>
                </span>
                {ticket?.closedAt && (
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatStandardDate(ticket.closedAt)}
                  </span>
                )}
              </div>
              <p className="text-slate-700">
                {ticket?.closureNotes || 'تم إتمام الإصلاح وإغلاق البلاغ في النظام.'}
              </p>

              {/* Maximo Attachment & Before/After Photos (On-Demand Photo Frames) */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(ticket?.hasClosurePhoto || ticket?.closurePhotoBase64) && (
                  <OnDemandPhotoSlot
                    loadedUrl={loadedVault?.closurePhotoBase64 || ticket?.closurePhotoBase64}
                    mediaType="image"
                    badgeLabel="بعد الإصلاح"
                    badgeTone="emerald"
                    sizeClass="w-20 h-20"
                    isLoading={loadingTarget === 'after_0'}
                    onClick={() => handleLoadAndPreviewGateMedia('after', 0)}
                  />
                )}

                {(currentItem.hasPhoto ||
                  currentItem.photoBase64 ||
                  (currentItem.mediaCount || 0) > 0) &&
                  (currentItem.mediaMeta && currentItem.mediaMeta.length > 0
                    ? currentItem.mediaMeta
                    : Array.from(
                        { length: currentItem.mediaCount || 1 },
                        (_, i) => ({ id: `gate_b_${i}`, type: 'image' as const })
                      )
                  ).map((meta, idx, arr) => (
                    <OnDemandPhotoSlot
                      key={meta.id || idx}
                      loadedUrl={
                        loadedVault?.media?.[idx]?.url ||
                        (idx === 0
                          ? loadedVault?.photoBase64 || currentItem.photoBase64
                          : undefined)
                      }
                      mediaType={meta.type || 'image'}
                      badgeLabel={arr.length > 1 ? `قبل #${idx + 1}` : 'قبل الإصلاح'}
                      badgeTone="slate"
                      sizeClass="w-20 h-20"
                      isLoading={loadingTarget === `before_${idx}`}
                      onClick={() => handleLoadAndPreviewGateMedia('before', idx)}
                    />
                  ))}

                {(ticket?.hasMaximoAttachment || ticket?.maximoAttachmentBase64) && (
                  <OnDemandPhotoSlot
                    loadedUrl={
                      loadedVault?.maximoAttachmentBase64 || ticket?.maximoAttachmentBase64
                    }
                    mediaType={ticket.maximoAttachmentType === 'pdf' ? 'pdf' : 'image'}
                    badgeLabel={ticket.maximoAttachmentType === 'pdf' ? 'PDF ماكسمو' : 'مرفق ماكسمو'}
                    badgeTone="blue"
                    sizeClass="w-20 h-20"
                    isLoading={loadingTarget === 'maximo_0'}
                    onClick={() => handleLoadAndPreviewGateMedia('maximo', 0)}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Step 1: Was it actually fixed? */}
          <div className="flex flex-col gap-2">
            <label className="font-bold text-slate-900">
              هل تم الإصلاح؟
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setIsFixed(true);
                  if (rating < 3) setRating(5);
                }}
                className={`p-3 rounded-xl border-2 font-bold flex flex-col items-center gap-1.5 transition ${
                  isFixed === true
                    ? 'bg-emerald-50 border-emerald-600 text-emerald-900 shadow-xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <CheckCircle2
                  className={`w-6 h-6 ${isFixed === true ? 'text-emerald-600' : 'text-slate-400'}`}
                />
                <span>نعم، تم الإصلاح</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsFixed(false);
                  setRating(1);
                }}
                className={`p-3 rounded-xl border-2 font-bold flex flex-col items-center gap-1.5 transition ${
                  isFixed === false
                    ? 'bg-rose-50 border-rose-600 text-rose-900 shadow-xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <XCircle
                  className={`w-6 h-6 ${isFixed === false ? 'text-rose-600' : 'text-slate-400'}`}
                />
                <span>لا، لم يتم الإصلاح</span>
              </button>
            </div>
          </div>

          {/* Step 2: Star Rating */}
          <div className="flex flex-col gap-1.5">
            <label className="font-bold text-slate-900">تقييم الخدمة:</label>
            <div className="flex items-center justify-center gap-2 bg-slate-50 border border-slate-200 rounded-xl py-2.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  className="p-1 transition transform active:scale-125"
                >
                  <Star
                    className={`w-7 h-7 ${
                      star <= rating
                        ? 'text-amber-400 fill-amber-400'
                        : 'text-slate-300'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Step 3: Photo & Feedback */}
          <div className="flex flex-col gap-2">
            <label className="font-bold text-slate-900">
              {isFixed
                ? 'ملاحظات وصورة (اختياري):'
                : 'سبب الرفض وصورة العطل (إلزامي):'}
            </label>

            <div className="flex gap-2">
              {photoBase64 ? (
                <div className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-300 shrink-0">
                  <img src={photoBase64} alt="" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotoBase64(undefined)}
                    className="absolute top-1 left-1 bg-rose-600 text-white p-1 rounded-md"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <label className="w-24 h-20 rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50 flex flex-col items-center justify-center gap-1 cursor-pointer shrink-0">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoUpload}
                    className="hidden"
                    disabled={isCompressing}
                  />
                  <Camera className="w-5 h-5 text-slate-500" />
                  <span className="text-[10px] font-bold text-slate-600">
                    {isCompressing ? 'جاري...' : 'إرفاق صورة'}
                  </span>
                </label>
              )}

              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                required={!isFixed}
                placeholder={
                  isFixed
                    ? 'ملاحظات...'
                    : 'سبب رفض الإغلاق...'
                }
                rows={3}
                className="flex-1 bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Step 4: Mandatory KSU Service Evaluation Form Confirmation when Approved */}
          {isFixed && (
            <div className="bg-blue-50 border-2 border-blue-300 rounded-2xl p-3.5 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-blue-950 text-xs">
                  نموذج تقييم الخدمة بالجامعة:
                </span>
                {ticket?.maximoNumber && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(ticket.maximoNumber!);
                      setCopiedMaximo(true);
                      setTimeout(() => setCopiedMaximo(false), 2000);
                    }}
                    className="px-2 py-1 rounded-lg bg-white border border-blue-300 text-blue-900 font-mono font-bold text-[11px] inline-flex items-center gap-1 hover:bg-blue-100"
                  >
                    <span>رقم البلاغ: {ticket.maximoNumber}</span>
                    {copiedMaximo ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>

              <a
                href={KSU_SERVICE_EVALUATION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-xs transition"
              >
                <ExternalLink className="w-4 h-4" />
                <span>فتح نموذج تقييم الخدمة (forms.ksu.edu.sa)</span>
              </a>

              <label className="flex items-start gap-2.5 bg-white border border-blue-200 rounded-xl p-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ksuConfirmed}
                  onChange={(e) => setKsuConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-400"
                />
                <span className="text-xs font-bold text-slate-900 leading-snug">
                  تم رفع التقييم برقم البلاغ بحالة (مكتمل)
                </span>
              </label>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isCompressing || (isFixed === true && !ksuConfirmed)}
            className={`w-full py-3 rounded-xl font-bold text-white shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
              isFixed
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {isSubmitting ? (
              <span>جاري الحفظ...</span>
            ) : isFixed ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>اعتماد إغلاق البلاغ</span>
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4" />
                <span>رفض الإغلاق وإعادة فتح البلاغ</span>
              </>
            )}
          </button>
        </form>
      </div>

      {previewGallery && (
        <ImageViewerModal
          src={previewGallery.items[previewGallery.initialIndex]?.url || null}
          items={previewGallery.items}
          initialIndex={previewGallery.initialIndex}
          title={previewGallery.title}
          onClose={() => setPreviewGallery(null)}
        />
      )}
    </div>
  );
};

