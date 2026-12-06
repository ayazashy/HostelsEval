// ============================================================================
// بطاقة المرفق الذكية المتوافقة مع الجوال (Mobile-First Facility Card V3)
// تدعم: الاختيارات المسبقة الدقيقة لكل مرفق، الوسائط المتعددة، ومحادثة تحديثات المرفق المستمرة
// ============================================================================

import React, { useState, useEffect } from 'react';
import {
  FixtureEvaluation,
  FixtureStatus,
  FixtureTemplate,
  FacilityCategoryCode,
  FacilityMediaItem,
  FacilityMediaVaultDoc,
  FacilityHistoryEvent,
} from '../../types/hostel';
import {
  DEFECT_TAGS,
  SERVICE_DEPARTMENTS,
  resolveEvaluationDepartment,
  KSU_SERVICE_EVALUATION_URL,
} from '../../config/facilityTemplates';
import { generateFixtureUID } from '../../utils/uidGenerator';
import {
  processFacilityMediaFile,
  compressAndWatermarkImage,
  formatStandardDate,
} from '../../utils/imageCompressor';
import {
  CloudSaveResult,
  appendFacilityChatMessage,
  evaluateClosedTicket,
  fetchFacilityMediaOnDemand,
} from '../../services/firestoreService';
import {
  sanitizeSafeHttpUrl,
  sanitizeSafeMediaDataUrl,
} from '../../utils/urlSanitizer';
import { ImageViewerModal, MediaGalleryEntry } from '../Common/ImageViewerModal';
import { OnDemandPhotoSlot } from '../Common/OnDemandPhotoSlot';
import {
  Camera,
  Image as ImageIcon,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Trash2,
  Check,
  Lock,
  MessageSquare,
  Wrench,
  FileText,
  ChevronDown,
  ChevronUp,
  Plus,
  Star,
  Send,
  ExternalLink,
  Copy,
  RotateCcw,
  X,
} from 'lucide-react';

interface FixtureCardProps {
  buildingId: string;
  wingId: number;
  floor: number;
  categoryCode: FacilityCategoryCode;
  template: FixtureTemplate;
  fixtureIndex: number;
  existingEvaluation?: FixtureEvaluation;
  inspectorName: string;
  onSave: (evaluation: FixtureEvaluation) => Promise<CloudSaveResult>;
  onRefresh?: () => void;
  isReadOnly?: boolean;
  isLockedByEvaluationGate?: boolean;
  onOpenGateModal?: () => void;
  onOpenLogin?: () => void;
}

export const FixtureCard: React.FC<FixtureCardProps> = ({
  buildingId,
  wingId,
  floor,
  categoryCode,
  template,
  fixtureIndex,
  existingEvaluation,
  inspectorName,
  onSave,
  onRefresh,
  isReadOnly = false,
  isLockedByEvaluationGate = false,
  onOpenGateModal,
  onOpenLogin,
}) => {
  const fixtureId = generateFixtureUID({
    buildingId,
    wingId,
    floor,
    categoryCode,
    fixtureTypeCode: template.typeCode,
    fixtureIndex,
  });

  const [status, setStatus] = useState<FixtureStatus>(
    existingEvaluation?.status || 'operational'
  );
  const [selectedDefects, setSelectedDefects] = useState<string[]>(
    existingEvaluation?.defects || []
  );
  const [notes, setNotes] = useState<string>(existingEvaluation?.notes || '');
  const [mediaList, setMediaList] = useState<FacilityMediaItem[]>(() => {
    if (existingEvaluation?.media && existingEvaluation.media.length > 0) {
      return existingEvaluation.media;
    }
    if (existingEvaluation?.photoBase64) {
      return [
        {
          id: 'legacy_photo',
          type: 'image',
          url: existingEvaluation.photoBase64,
          capturedAt: existingEvaluation.updatedAt,
          capturedBy: existingEvaluation.inspectorName,
        },
      ];
    }
    return [];
  });

  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [showAllDefects, setShowAllDefects] = useState<boolean>(false);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [previewGallery, setPreviewGallery] = useState<{
    items: MediaGalleryEntry[];
    initialIndex: number;
    title: string;
  } | null>(null);
  const [isProcessingMedia, setIsProcessingMedia] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    status: 'idle' | 'cloud_success' | 'local_only' | 'error';
    message?: string;
  }>({ status: 'idle' });

  // Per-Facility Chat Thread State
  const [chatText, setChatText] = useState<string>('');
  const [chatPhotoBase64, setChatPhotoBase64] = useState<string | undefined>(undefined);
  const [isSendingChat, setIsSendingChat] = useState<boolean>(false);
  const [quickRejectReason, setQuickRejectReason] = useState<string>('');
  const [showRejectInput, setShowRejectInput] = useState<boolean>(false);
  const [chatKsuConfirmed, setChatKsuConfirmed] = useState<boolean>(false);
  const [copiedMaximo, setCopiedMaximo] = useState<boolean>(false);

  // On-Demand Media Vault State (so images are only downloaded when touched)
  const [loadedVault, setLoadedVault] = useState<FacilityMediaVaultDoc | null>(null);
  const [isLoadingOnDemandMedia, setIsLoadingOnDemandMedia] = useState<boolean>(false);

  const handleFetchAndPreviewMedia = async (
    target: 'before' | 'after' | 'maximo' | 'chat' | 'populate_list' = 'before',
    beforeIndex: number = 0,
    historyEventId?: string
  ) => {
    setIsLoadingOnDemandMedia(true);
    try {
      let vault = loadedVault;
      if (!vault) {
        vault = await fetchFacilityMediaOnDemand(fixtureId);
        if (vault) {
          setLoadedVault(vault);
          if (vault.media && vault.media.length > 0 && mediaList.length === 0) {
            setMediaList(vault.media);
          } else if (vault.photoBase64 && mediaList.length === 0) {
            setMediaList([
              {
                id: 'vault_photo',
                type: 'image',
                url: vault.photoBase64,
                capturedAt: vault.updatedAt,
              },
            ]);
          }
        }
      }

      if (!vault) return;

      if (target === 'maximo') {
        const maxUrl =
          vault.maximoAttachmentBase64 ||
          existingEvaluation?.maintenanceTicket?.maximoAttachmentBase64;
        const maxType =
          vault.maximoAttachmentType ||
          existingEvaluation?.maintenanceTicket?.maximoAttachmentType;
        const maxName =
          vault.maximoAttachmentName ||
          existingEvaluation?.maintenanceTicket?.maximoAttachmentName ||
          `Maximo_${existingEvaluation?.maintenanceTicket?.maximoNumber || fixtureId}.pdf`;
        if (maxUrl && (maxType === 'pdf' || maxUrl.startsWith('data:application/pdf'))) {
          const a = document.createElement('a');
          a.href = maxUrl;
          a.download = maxName;
          a.click();
          return;
        }
      }

      if (target === 'chat' && historyEventId) {
        const evMedia = vault.historyMediaById?.[historyEventId] || [];
        const chatEntries: MediaGalleryEntry[] = evMedia
          .filter((m) => !!m?.url)
          .map((m, idx) => ({
            url: m.url,
            type: m.type || 'image',
            name: m.name,
            label: evMedia.length > 1 ? `مرفق المحادثة (#${idx + 1})` : 'مرفق المحادثة',
          }));
        if (chatEntries.length > 0) {
          setPreviewGallery({
            items: chatEntries,
            initialIndex: Math.max(0, Math.min(beforeIndex, chatEntries.length - 1)),
            title: `توثيق ${template.nameAr} (#${fixtureIndex})`,
          });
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
            label:
              baseMedia.length > 1
                ? `صورة البلاغ قبل الإصلاح (#${idx + 1})`
                : 'صورة البلاغ قبل الإصلاح',
          });
        }
      });

      const beforeLen = entries.length;
      let afterIdx = -1;
      let maximoIdx = -1;

      const afterUrl =
        vault.closurePhotoBase64 || existingEvaluation?.maintenanceTicket?.closurePhotoBase64;
      if (afterUrl) {
        afterIdx = entries.length;
        entries.push({
          url: afterUrl,
          type: 'image',
          label: 'صورة الفني بعد الإصلاح',
        });
      }

      const maxUrl =
        vault.maximoAttachmentBase64 ||
        existingEvaluation?.maintenanceTicket?.maximoAttachmentBase64;
      const maxType =
        vault.maximoAttachmentType ||
        existingEvaluation?.maintenanceTicket?.maximoAttachmentType;
      if (maxUrl && maxType !== 'pdf' && !maxUrl.startsWith('data:application/pdf')) {
        maximoIdx = entries.length;
        entries.push({
          url: maxUrl,
          type: 'image',
          name:
            vault.maximoAttachmentName ||
            existingEvaluation?.maintenanceTicket?.maximoAttachmentName,
          label: 'مرفق بلاغ ماكسمو',
        });
      }

      if (entries.length === 0) return;

      let idxToOpen = 0;
      if (target === 'before') {
        idxToOpen = Math.max(0, Math.min(beforeIndex, Math.max(0, beforeLen - 1)));
      } else if (target === 'after' && afterIdx >= 0) {
        idxToOpen = afterIdx;
      } else if (target === 'maximo' && maximoIdx >= 0) {
        idxToOpen = maximoIdx;
      }

      setPreviewGallery({
        items: entries,
        initialIndex: idxToOpen,
        title: `توثيق ${template.nameAr} (#${fixtureIndex})`,
      });
    } finally {
      setIsLoadingOnDemandMedia(false);
    }
  };

  const [autoDownloadEnabled, setAutoDownloadEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hostels_leader_auto_download_images') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handleAutoDownloadChange = (e: Event) => {
      const customEv = e as CustomEvent<boolean>;
      if (typeof customEv.detail === 'boolean') {
        setAutoDownloadEnabled(customEv.detail);
      } else {
        try {
          setAutoDownloadEnabled(
            localStorage.getItem('hostels_leader_auto_download_images') === 'true'
          );
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('hostels_auto_download_images_changed', handleAutoDownloadChange);
    return () =>
      window.removeEventListener('hostels_auto_download_images_changed', handleAutoDownloadChange);
  }, []);

  useEffect(() => {
    if (existingEvaluation) {
      setStatus(existingEvaluation.status);
      setSelectedDefects(existingEvaluation.defects || []);
      setNotes(existingEvaluation.notes || '');
      if (existingEvaluation.media && existingEvaluation.media.length > 0) {
        setMediaList(existingEvaluation.media);
      } else if (existingEvaluation.photoBase64) {
        setMediaList([
          {
            id: 'legacy_photo',
            type: 'image',
            url: existingEvaluation.photoBase64,
            capturedAt: existingEvaluation.updatedAt,
            capturedBy: existingEvaluation.inspectorName,
          },
        ]);
      } else {
        setMediaList([]);
      }
    } else {
      setStatus('operational');
      setSelectedDefects([]);
      setNotes('');
      setMediaList([]);
    }
  }, [existingEvaluation, fixtureId]);

  useEffect(() => {
    let cancelled = false;
    if (!autoDownloadEnabled || !existingEvaluation) return;
    const hasRemoteMedia =
      existingEvaluation.hasPhoto ||
      (existingEvaluation.mediaCount || 0) > 0 ||
      !!existingEvaluation.maintenanceTicket?.hasClosurePhoto ||
      !!existingEvaluation.maintenanceTicket?.hasMaximoAttachment;
    if (!hasRemoteMedia) return;

    fetchFacilityMediaOnDemand(fixtureId).then((vault) => {
      if (cancelled || !vault) return;
      if (vault.media && vault.media.length > 0) {
        setMediaList(vault.media);
      } else if (vault.photoBase64) {
        setMediaList([
          {
            id: 'legacy_photo',
            type: 'image',
            url: vault.photoBase64,
            capturedAt: existingEvaluation.updatedAt,
            capturedBy: existingEvaluation.inspectorName,
          },
        ]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [autoDownloadEnabled, existingEvaluation, fixtureId]);

  const checkPermissionAndGate = (): boolean => {
    if (isReadOnly) {
      if (onOpenLogin) onOpenLogin();
      return false;
    }
    if (isLockedByEvaluationGate) {
      if (onOpenGateModal) onOpenGateModal();
      return false;
    }
    return true;
  };

  // Fixture-specific pre-defined defect tags from نطاق بلاغات الصيانة العامة.docx
  const primaryDefects = React.useMemo(() => {
    const defaultIds = template.defaultDefectTags || [];
    const matched = defaultIds
      .map((id) => DEFECT_TAGS.find((t) => t.id === id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    // Also include any already-selected defects so they remain visible
    for (const selId of selectedDefects) {
      if (!matched.some((m) => m.id === selId)) {
        const found = DEFECT_TAGS.find((t) => t.id === selId);
        if (found) matched.push(found);
      }
    }
    return matched.length > 0 ? matched : DEFECT_TAGS.slice(0, 12);
  }, [template.defaultDefectTags, selectedDefects]);

  const trackFilteredTags = React.useMemo(() => {
    const LEGACY_IDS = new Set([
      'leak',
      'rust',
      'broken',
      'detached',
      'clogged',
      'low_pressure',
      'bad_odor',
      'cold_heater',
      'dirty_walls',
      'exhaust_dead',
    ]);
    return DEFECT_TAGS.filter((t) => {
      if (LEGACY_IDS.has(t.id)) return false;
      const isCleaningTag = t.department === 'cleaning' || t.department === 'pest_control';
      return categoryCode === 'CLN' ? isCleaningTag : !isCleaningTag;
    });
  }, [categoryCode]);

  const visibleDefects = showAllDefects ? trackFilteredTags : primaryDefects;

  // 1-Tap Quick "Operational" Save for fast mobile walkthroughs
  const handleQuickMarkOperational = async () => {
    if (!checkPermissionAndGate()) return;

    setStatus('operational');
    setSelectedDefects([]);
    setIsExpanded(false);
    setIsSaving(true);

    const primaryImage = mediaList.find((m) => m.type === 'image')?.url;
    const evaluationData: FixtureEvaluation = {
      id: fixtureId,
      buildingId,
      wingId,
      floor,
      categoryCode,
      fixtureTypeCode: template.typeCode,
      fixtureIndex,
      status: 'operational',
      defects: [],
      notes: '',
      rating: 5,
      photoBase64: primaryImage,
      hasPhoto: mediaList.length > 0,
      media: mediaList,
      history: existingEvaluation?.history,
      maintenanceTicket: existingEvaluation?.maintenanceTicket,
      inspectorName,
      updatedAt: new Date().toISOString(),
    };

    try {
      const res = await onSave(evaluationData);
      setIsSaving(false);
      setSaveFeedback({
        status: res.cloudSynced ? 'cloud_success' : 'local_only',
        message: res.cloudSynced ? 'سليم' : 'حُفظ محلياً',
      });
    } catch {
      setIsSaving(false);
      setSaveFeedback({ status: 'error', message: 'تعذر الحفظ' });
    }

    setTimeout(() => setSaveFeedback({ status: 'idle' }), 3000);
  };

  const handleOpenIssueReport = (targetStatus: FixtureStatus = 'needs_maintenance') => {
    if (!checkPermissionAndGate()) return;
    if (status === 'operational') {
      setStatus(targetStatus);
    }
    setIsExpanded(true);
  };

  const toggleDefect = (defectId: string) => {
    let nextDefects: string[];
    if (selectedDefects.includes(defectId)) {
      nextDefects = selectedDefects.filter((d) => d !== defectId);
    } else {
      nextDefects = [...selectedDefects, defectId];
      if (status === 'operational') {
        setStatus('needs_maintenance');
      }
    }
    setSelectedDefects(nextDefects);
  };

  const handleMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (mediaList.length + files.length > 12) {
      alert('الحد الأقصى 12 ملف وسائط لكل مرفق.');
      return;
    }

    setIsProcessingMedia(true);
    try {
      const newItems: FacilityMediaItem[] = [];
      for (let i = 0; i < files.length; i++) {
        const item = await processFacilityMediaFile(files[i], {
          fixtureId,
          actorName: inspectorName,
        });
        newItems.push(item);
      }
      setMediaList((prev) => [...prev, ...newItems]);
    } catch (err: any) {
      alert(err?.message || 'حدث خطأ أثناء معالجة وضغط الملف المرفق');
    } finally {
      setIsProcessingMedia(false);
      e.target.value = '';
    }
  };

  const handleRemoveMedia = (id: string) => {
    setMediaList((prev) => prev.filter((m) => m.id !== id));
  };

  const handleCardSave = async () => {
    if (!checkPermissionAndGate()) return;

    setIsSaving(true);
    setSaveFeedback({ status: 'idle' });

    const primaryImage = mediaList.find((m) => m.type === 'image')?.url;

    const evaluationData: FixtureEvaluation = {
      id: fixtureId,
      buildingId,
      wingId,
      floor,
      categoryCode,
      fixtureTypeCode: template.typeCode,
      fixtureNameAr: template.nameAr,
      fixtureNameEn: template.nameEn,
      fixtureIndex,
      status,
      defects: selectedDefects,
      notes,
      rating: status === 'operational' ? 5 : status === 'needs_maintenance' ? 3 : 1,
      photoBase64: primaryImage,
      hasPhoto: mediaList.length > 0,
      media: mediaList,
      history: existingEvaluation?.history,
      maintenanceTicket: existingEvaluation?.maintenanceTicket,
      inspectorName,
      updatedAt: new Date().toISOString(),
    };

    try {
      const res = await onSave(evaluationData);
      setIsSaving(false);
      setIsExpanded(false);

      if (res && res.cloudSynced) {
        setSaveFeedback({
          status: 'cloud_success',
          message: 'تم فتح/تحديث البلاغ سحابياً',
        });
      } else if (res && res.success) {
        setSaveFeedback({
          status: 'local_only',
          message: 'حُفظ محلياً',
        });
      } else {
        setSaveFeedback({
          status: 'error',
          message: res?.cloudError || 'تعذر الحفظ',
        });
      }
    } catch (err: any) {
      setIsSaving(false);
      setSaveFeedback({
        status: 'error',
        message: err?.message || 'حدث خطأ أثناء الحفظ',
      });
    }

    setTimeout(() => {
      setSaveFeedback({ status: 'idle' });
    }, 4000);
  };

  // Send a message/photo inside the Facility Chat Thread
  const handleChatPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessingMedia(true);
    try {
      const res = await compressAndWatermarkImage(file, {
        fixtureId,
        inspectorName,
      });
      setChatPhotoBase64(res.base64);
    } catch (err: any) {
      alert(err?.message || 'تعذر ضغط الصورة');
    } finally {
      setIsProcessingMedia(false);
      e.target.value = '';
    }
  };

  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) {
      if (onOpenLogin) onOpenLogin();
      return;
    }
    if (!chatText.trim() && !chatPhotoBase64) return;

    setIsSendingChat(true);
    try {
      const baseEval: FixtureEvaluation = existingEvaluation || {
        id: fixtureId,
        buildingId,
        wingId,
        floor,
        categoryCode,
        fixtureTypeCode: template.typeCode,
        fixtureNameAr: template.nameAr,
        fixtureNameEn: template.nameEn,
        fixtureIndex,
        status,
        defects: selectedDefects,
        notes,
        rating: 5,
        hasPhoto: false,
        inspectorName,
        updatedAt: new Date().toISOString(),
      };

      await appendFacilityChatMessage(baseEval, {
        message: chatText.trim() || 'مرفق صورة تحديث للمرفق',
        actorName: inspectorName,
        actorRole: 'leader',
        photoBase64: chatPhotoBase64,
      });

      setChatText('');
      setChatPhotoBase64(undefined);
      onRefresh?.();
    } finally {
      setIsSendingChat(false);
    }
  };

  // Direct Approve / Reject from inside the Facility Chat Thread
  const handleQuickApproveInThread = async () => {
    if (!existingEvaluation || isReadOnly) return;
    if (!chatKsuConfirmed) {
      alert('يرجى فتح رابط تقييم الخدمة وإدخال رقم البلاغ (مكتمل) ثم تأكيد إتمام التقييم أولاً.');
      return;
    }
    setIsSendingChat(true);
    try {
      const res = await evaluateClosedTicket(existingEvaluation, {
        isFixed: true,
        rating: 5,
        feedback: 'تمت معاينة المرفق واعتماد الإصلاح من داخل محادثة المرفق',
        leaderName: inspectorName,
        ksuEvaluationConfirmed: true,
      });
      if (!res.success || !res.cloudSynced) {
        alert(
          res.cloudError || 'تعذر مزامنة الاعتماد مع السحابة، يرجى المحاولة مجدداً'
        );
        return;
      }
      setChatKsuConfirmed(false);
      onRefresh?.();
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleQuickRejectInThread = async () => {
    if (!existingEvaluation || isReadOnly) return;
    if (!quickRejectReason.trim()) {
      alert('يرجى كتابة سبب الرفض ليظهر للفني عند إعادة فتح البلاغ');
      return;
    }
    setIsSendingChat(true);
    try {
      const res = await evaluateClosedTicket(existingEvaluation, {
        isFixed: false,
        rating: 1,
        feedback: quickRejectReason.trim(),
        leaderName: inspectorName,
      });
      if (!res.success || !res.cloudSynced) {
        alert(
          res.cloudError || 'تعذر مزامنة رفض الإغلاق مع السحابة، يرجى المحاولة مجدداً'
        );
        return;
      }
      setShowRejectInput(false);
      setQuickRejectReason('');
      onRefresh?.();
    } finally {
      setIsSendingChat(false);
    }
  };

  const historyList: FacilityHistoryEvent[] = existingEvaluation?.history || [];
  const ticket = existingEvaluation?.maintenanceTicket;
  const isEvaluatedBefore = !!existingEvaluation;

  // Determine routed department badge dynamically from current fixture + selected defects
  const activeDeptKey = resolveEvaluationDepartment({
    categoryCode,
    fixtureTypeCode: template.typeCode,
    defects: selectedDefects,
  });
  const activeDeptInfo = SERVICE_DEPARTMENTS[activeDeptKey];

  const getCardStyle = () => {
    if (ticket?.status === 'pending_evaluation') {
      return 'border-purple-300 bg-purple-50/40';
    }
    if (ticket?.status === 'reopened') {
      return 'border-rose-400 bg-rose-50/50 ring-1 ring-rose-200';
    }
    if (status === 'broken') return 'border-rose-300 bg-rose-50/30';
    if (status === 'needs_maintenance') return 'border-amber-300 bg-amber-50/30';
    if (isEvaluatedBefore) return 'border-emerald-200 bg-white';
    return 'border-slate-200 bg-white';
  };

  return (
    <div
      className={`rounded-2xl border p-3.5 sm:p-4 transition shadow-xs ${getCardStyle()} flex flex-col gap-3`}
    >
      {/* Compact Mobile-First Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
              status === 'broken'
                ? 'bg-rose-100 text-rose-700'
                : status === 'needs_maintenance'
                ? 'bg-amber-100 text-amber-700'
                : isEvaluatedBefore
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            #{fixtureIndex}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-slate-900 leading-snug">
              {template.nameAr} ({fixtureIndex})
            </h4>
            <p className="text-[10px] text-slate-500 leading-snug mt-0.5">{template.nameEn}</p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              <span className="text-[10px] font-mono text-slate-500">{fixtureId}</span>
              {status !== 'operational' && activeDeptInfo && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${activeDeptInfo.badgeClass}`}
                >
                  {activeDeptInfo.nameAr}
                </span>
              )}
              {ticket?.maximoNumber && (
                <span className="text-[10px] font-mono font-bold bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded border border-blue-200">
                  ماكسمو #{ticket.maximoNumber}
                </span>
              )}
              {sanitizeSafeHttpUrl(ticket?.maximoUrl) && (
                <a
                  href={sanitizeSafeHttpUrl(ticket?.maximoUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-[10px] font-bold bg-blue-600 hover:bg-blue-700 text-white px-2 py-0.5 rounded inline-flex items-center gap-1 transition"
                >
                  <ExternalLink className="w-2.5 h-2.5" />
                  <span>رابط ماكسيمو</span>
                </a>
              )}
              {ticket?.status === 'verified_closed' && ticket?.ksuEvaluationConfirmed && (
                <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>تم تقييم الخدمة (مكتمل)</span>
                </span>
              )}
              {ticket?.status === 'pending_evaluation' && (
                <span className="text-[10px] font-bold bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full border border-purple-300 inline-flex items-center gap-1">
                  <Star className="w-3 h-3" />
                  <span>بانتظار معاينتك واعتمادك</span>
                </span>
              )}
              {ticket?.status === 'reopened' && (
                <span className="text-[10px] font-bold bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full border border-rose-300 inline-flex items-center gap-1">
                  <RotateCcw className="w-3 h-3" />
                  <span>معاد فتحه</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Facility Chat / History Thread Button & Save Feedback */}
        <div className="flex items-center gap-1.5 shrink-0">
          {saveFeedback.status !== 'idle' && (
            <span
              className={`text-[11px] px-2 py-1 rounded-lg font-bold border ${
                saveFeedback.status === 'cloud_success'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : saveFeedback.status === 'local_only'
                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                  : 'bg-rose-100 text-rose-800 border-rose-300'
              }`}
            >
              {saveFeedback.message}
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 transition border ${
              ticket?.status === 'pending_evaluation'
                ? 'bg-purple-600 text-white border-purple-700 shadow-xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
            }`}
            title="شريط محادثة وتحديثات المرفق"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>المحادثة ({historyList.length})</span>
          </button>
        </div>
      </div>

      {/* Summary of Active Defects & On-Demand Media Button when collapsed */}
      {!isExpanded &&
        (selectedDefects.length > 0 ||
          mediaList.length > 0 ||
          existingEvaluation?.hasPhoto ||
          (existingEvaluation?.mediaCount || 0) > 0 ||
          notes) && (
        <div className="flex flex-col gap-2 bg-white/80 p-2.5 rounded-xl border border-slate-200/80">
          {selectedDefects.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selectedDefects.map((dId) => {
                const tag = DEFECT_TAGS.find((t) => t.id === dId);
                return (
                  <span
                    key={dId}
                    className="text-[11px] px-2 py-0.5 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 font-bold"
                  >
                    {tag ? `${tag.labelAr} (${tag.labelEn})` : dId}
                  </span>
                );
              })}
            </div>
          )}

          {notes && <p className="text-xs text-slate-600 leading-relaxed">ملاحظة: {notes}</p>}

          {mediaList.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pb-1">
              {mediaList.map((item, idx) => (
                <OnDemandPhotoSlot
                  key={item.id || idx}
                  loadedUrl={item.url}
                  mediaType={item.type || 'image'}
                  badgeLabel={mediaList.length > 1 ? `صورة #${idx + 1}` : 'صورة العطل'}
                  badgeTone="slate"
                  sizeClass="w-16 h-16"
                  onClick={() =>
                    setPreviewGallery({
                      items: mediaList.map((m, i) => ({
                        url: m.url,
                        type: m.type || 'image',
                        name: m.name,
                        label: `مرفق ${template.nameAr} (#${i + 1})`,
                      })),
                      initialIndex: idx,
                      title: `توثيق ${template.nameAr} (#${fixtureIndex})`,
                    })
                  }
                />
              ))}
            </div>
          ) : (
            (existingEvaluation?.hasPhoto || (existingEvaluation?.mediaCount || 0) > 0) && (
              <div className="flex flex-wrap items-center gap-2 pb-1">
                {(existingEvaluation?.mediaMeta && existingEvaluation.mediaMeta.length > 0
                  ? existingEvaluation.mediaMeta
                  : Array.from(
                      { length: existingEvaluation?.mediaCount || 1 },
                      (_, i) => ({ id: `m_${i}`, type: 'image' as const })
                    )
                ).map((meta, idx, arr) => (
                  <OnDemandPhotoSlot
                    key={meta.id || idx}
                    loadedUrl={loadedVault?.media?.[idx]?.url}
                    mediaType={meta.type || 'image'}
                    badgeLabel={arr.length > 1 ? `صورة #${idx + 1}` : 'صورة مرفقة'}
                    badgeTone="slate"
                    sizeClass="w-20 h-20"
                    isLoading={isLoadingOnDemandMedia}
                    onClick={() => handleFetchAndPreviewMedia('before', idx)}
                  />
                ))}
              </div>
            )
          )}
        </div>
      )}

      {/* Quick Action Bar (Thumb-Friendly for Phone Users) */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          disabled={isSaving}
          onClick={handleQuickMarkOperational}
          className={`py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition border ${
            isEvaluatedBefore && status === 'operational'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-slate-50 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border-slate-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>سليم</span>
        </button>

        <button
          type="button"
          onClick={() => handleOpenIssueReport('needs_maintenance')}
          className={`py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition border ${
            status === 'needs_maintenance'
              ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
              : 'bg-slate-50 hover:bg-amber-50 text-slate-700 hover:text-amber-700 border-slate-200'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{categoryCode === 'CLN' ? 'يحتاج نظافة/رش' : 'يحتاج صيانة'}</span>
        </button>

        <button
          type="button"
          onClick={() => handleOpenIssueReport('broken')}
          className={`py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition border ${
            status === 'broken'
              ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
              : 'bg-slate-50 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border-slate-200'
          }`}
        >
          <XCircle className="w-4 h-4 shrink-0" />
          <span>عاطل / طارئ</span>
        </button>
      </div>

      {/* Expand/Collapse Toggle if already has issue */}
      {(status !== 'operational' || isExpanded) && (
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          className="text-[11px] font-bold text-blue-700 hover:text-blue-800 flex items-center justify-center gap-1 py-1 bg-blue-50/60 rounded-lg border border-blue-100"
        >
          {isExpanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>إخفاء التفاصيل</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>تفاصيل العطل والصور ({mediaList.length})</span>
            </>
          )}
        </button>
      )}

      {/* Expanded Issue & Multi-Media Editor */}
      {isExpanded && (
        <div className="flex flex-col gap-3.5 pt-2 border-t border-slate-200 animate-in fade-in duration-150">
          {/* Standardized Pre-Defined Defect Chips */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800">
                نوع العطل:
              </label>
              <button
                type="button"
                onClick={() => setShowAllDefects(!showAllDefects)}
                className="text-[11px] font-bold text-blue-600 hover:underline shrink-0"
              >
                {showAllDefects ? 'أعطال المرفق' : 'كل الأعطال (+)'}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {visibleDefects.map((defect) => {
                const isSelected = selectedDefects.includes(defect.id);
                return (
                  <button
                    key={defect.id}
                    type="button"
                    onClick={() => toggleDefect(defect.id)}
                    className={`text-right px-3 py-1.5 rounded-xl border transition flex flex-col ${
                      isSelected
                        ? defect.severity === 'critical'
                          ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                          : 'bg-amber-500 border-amber-500 text-white shadow-xs'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="text-xs font-bold">{defect.labelAr}</span>
                    <span
                      className={`text-[10px] ${
                        isSelected ? 'text-white/90' : 'text-slate-500'
                      }`}
                    >
                      {defect.labelEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Multi-Media Uploader (Multiple Photos, Short Video, PDF) */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label className="text-xs font-bold text-slate-800">
                المرفقات والصور ({mediaList.length}):
              </label>
              {isProcessingMedia && (
                <span className="text-[11px] font-bold text-blue-600 animate-pulse">
                  جاري معالجة الصورة...
                </span>
              )}
            </div>

            {mediaList.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 py-1">
                {mediaList.map((item, idx) => (
                  <div
                    key={item.id}
                    className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-300 bg-slate-100 shrink-0 group"
                  >
                    {item.type === 'image' ? (
                      <img
                        src={item.url}
                        alt="مرفق"
                        onClick={() =>
                          setPreviewGallery({
                            items: mediaList.map((m, i) => ({
                              url: m.url,
                              type: m.type || 'image',
                              name: m.name,
                              label: `مرفق ${template.nameAr} (#${i + 1})`,
                            })),
                            initialIndex: idx,
                            title: `توثيق ${template.nameAr} (#${fixtureIndex})`,
                          })
                        }
                        className="w-full h-full object-cover cursor-pointer"
                      />
                    ) : item.type === 'video' ? (
                      <video
                        src={item.url}
                        controls
                        className="w-full h-full object-cover bg-black"
                      />
                    ) : (
                      <a
                        href={sanitizeSafeMediaDataUrl(item.url) || '#'}
                        download={item.name || 'document.pdf'}
                        className="w-full h-full flex flex-col items-center justify-center bg-rose-50 text-rose-700 text-[10px] font-bold p-1 text-center leading-tight"
                      >
                        <FileText className="w-5 h-5 mb-0.5 shrink-0" />
                        <span className="w-full break-words">{item.name || 'PDF'}</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveMedia(item.id)}
                      className="absolute top-1 left-1 bg-rose-600 text-white p-1 rounded-lg shadow-sm"
                      title="حذف المرفق"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="cursor-pointer border-2 border-dashed border-blue-300 hover:border-blue-500 rounded-xl p-3 flex items-center justify-center gap-2 bg-blue-50/50 hover:bg-blue-50 transition active:scale-98">
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleMediaUpload}
                  className="hidden"
                  disabled={isProcessingMedia}
                />
                <Camera className="w-5 h-5 text-blue-600 shrink-0" />
                <span className="font-bold text-xs text-blue-900">التقاط صورة</span>
              </label>

              <label className="cursor-pointer border-2 border-dashed border-slate-300 hover:border-violet-500 rounded-xl p-3 flex items-center justify-center gap-2 bg-slate-50 hover:bg-violet-50/40 transition active:scale-98">
                <input
                  type="file"
                  accept="image/*,video/*,application/pdf"
                  multiple
                  onChange={handleMediaUpload}
                  className="hidden"
                  disabled={isProcessingMedia}
                />
                <Plus className="w-5 h-5 text-violet-600 shrink-0" />
                <span className="font-bold text-xs text-slate-800">صور / فيديو</span>
              </label>
            </div>
          </div>

          {/* Optional Side Note / Clarification */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold text-slate-800">
              ملاحظات (اختياري):
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="وصف موقع أو تفاصيل العطل..."
              rows={2}
              className="w-full text-xs bg-white border border-slate-300 rounded-xl p-2.5 text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Save Button */}
          <button
            type="button"
            onClick={handleCardSave}
            disabled={isSaving || isProcessingMedia}
            className={`w-full py-3 px-4 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm ${
              isReadOnly
                ? 'bg-slate-200 text-slate-700'
                : status === 'broken'
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : status === 'needs_maintenance'
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            {isReadOnly ? (
              <>
                <Lock className="w-4 h-4" />
                <span>تسجيل الدخول مطلوب</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>
                  {isSaving
                    ? 'جاري الحفظ...'
                    : `حفظ وإرسال البلاغ (${activeDeptInfo?.nameAr || 'الصيانة'})`}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Per-Facility Continuous Chat & Lifecycle Thread Modal (محادثة وتحديثات المرفق المستمرة) */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
            {/* Modal Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-emerald-400" />
                  <span>محادثة وتاريخ المرفق: {template.nameAr} (#{fixtureIndex})</span>
                </h3>
                <p className="text-[11px] font-mono text-slate-300 mt-0.5">
                  {fixtureId} • {template.nameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body: Active Ticket Banner + Before/After Approval + Chat Thread */}
            <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-3 bg-slate-50">
              {/* Current Ticket Status & Direct Before/After Approval Box */}
              {ticket && (
                <div className="bg-white border border-blue-200 rounded-2xl p-3.5 text-xs flex flex-col gap-2.5 shadow-xs">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-blue-600" />
                      <span>مسار البلاغ ({activeDeptInfo?.nameAr}):</span>
                    </span>
                    <span className="font-bold px-2.5 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900">
                      {ticket.status === 'open'
                        ? 'مفتوح لدى القسم المختص'
                        : ticket.status === 'in_progress'
                        ? 'قيد المعالجة والتنفيذ'
                        : ticket.status === 'pending_evaluation'
                        ? 'تم الإصلاح - بانتظار معاينتك واعتمادك'
                        : ticket.status === 'reopened'
                        ? 'مرفوض ومعاد فتحه'
                        : 'مغلق ومعتمد نهائياً'}
                    </span>
                  </div>

                  {/* Side-by-Side Before & After Images when closed by Technician (On-Demand Photo Frames) */}
                  {(existingEvaluation?.hasPhoto ||
                    existingEvaluation?.photoBase64 ||
                    ticket.hasClosurePhoto ||
                    ticket.closurePhotoBase64) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-2 flex flex-col gap-1.5">
                        <span className="text-[10px] font-bold text-rose-700">
                          صور البلاغ قبل الإصلاح ({existingEvaluation?.mediaCount || 1}):
                        </span>
                        {existingEvaluation?.hasPhoto || existingEvaluation?.photoBase64 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {(existingEvaluation?.mediaMeta &&
                            existingEvaluation.mediaMeta.length > 0
                              ? existingEvaluation.mediaMeta
                              : Array.from(
                                  { length: existingEvaluation?.mediaCount || 1 },
                                  (_, i) => ({ id: `before_${i}`, type: 'image' as const })
                                )
                            ).map((meta, idx, arr) => (
                              <OnDemandPhotoSlot
                                key={meta.id || idx}
                                loadedUrl={
                                  loadedVault?.media?.[idx]?.url ||
                                  (idx === 0
                                    ? loadedVault?.photoBase64 ||
                                      existingEvaluation?.photoBase64
                                    : undefined)
                                }
                                mediaType={meta.type || 'image'}
                                badgeLabel={arr.length > 1 ? `قبل #${idx + 1}` : 'قبل الإصلاح'}
                                badgeTone="slate"
                                sizeClass="w-20 h-20"
                                isLoading={isLoadingOnDemandMedia}
                                onClick={() => handleFetchAndPreviewMedia('before', idx)}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="h-20 flex items-center justify-center text-[10px] text-slate-400">
                            بدون صورة قبل
                          </div>
                        )}
                      </div>

                      <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-2 flex flex-col gap-1.5">
                        <span className="text-[10px] font-bold text-emerald-800">
                          صورة الفني (بعد الإصلاح):
                        </span>
                        {ticket.hasClosurePhoto || ticket.closurePhotoBase64 ? (
                          <OnDemandPhotoSlot
                            loadedUrl={
                              loadedVault?.closurePhotoBase64 || ticket.closurePhotoBase64
                            }
                            mediaType="image"
                            badgeLabel="بعد الإصلاح"
                            badgeTone="emerald"
                            sizeClass="w-20 h-20"
                            isLoading={isLoadingOnDemandMedia}
                            onClick={() => handleFetchAndPreviewMedia('after', 0)}
                          />
                        ) : (
                          <div className="h-20 flex items-center justify-center text-[10px] text-slate-400">
                            بانتظار صورة الإصلاح
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Linked Maximo Ticket Info (Number + Direct Link + Attachment) */}
                  {(ticket.maximoNumber ||
                    ticket.maximoUrl ||
                    ticket.hasMaximoAttachment ||
                    ticket.maximoAttachmentBase64) && (
                    <div className="flex flex-wrap items-center gap-2 bg-blue-50/70 border border-blue-200 rounded-xl p-2.5">
                      {ticket.maximoNumber && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(ticket.maximoNumber!);
                            setCopiedMaximo(true);
                            setTimeout(() => setCopiedMaximo(false), 2000);
                          }}
                          className="font-mono font-bold bg-white border border-blue-300 text-blue-900 px-2 py-1 rounded-lg text-[11px] inline-flex items-center gap-1 hover:bg-blue-100"
                          title="نسخ رقم البلاغ"
                        >
                          <span>رقم ماكسمو: #{ticket.maximoNumber}</span>
                          {copiedMaximo ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      )}

                      {sanitizeSafeHttpUrl(ticket.maximoUrl) && (
                        <a
                          href={sanitizeSafeHttpUrl(ticket.maximoUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] inline-flex items-center gap-1 transition"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>فتح رابط البلاغ في ماكسيمو</span>
                        </a>
                      )}

                      {(ticket.hasMaximoAttachment || ticket.maximoAttachmentBase64) && (
                        <button
                          type="button"
                          disabled={isLoadingOnDemandMedia}
                          onClick={() => handleFetchAndPreviewMedia('maximo')}
                          className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 font-bold text-[11px] inline-flex items-center gap-1"
                        >
                          {ticket.maximoAttachmentType === 'pdf' ? (
                            <>
                              <FileText className="w-3 h-3 text-rose-600" />
                              <span>تحميل ملف البلاغ (PDF)</span>
                            </>
                          ) : (
                            <>
                              <ImageIcon className="w-3 h-3 text-blue-600" />
                              <span>معاينة مرفق البلاغ (عند الطلب)</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {ticket.status === 'verified_closed' && ticket.ksuEvaluationConfirmed && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>تم تأكيد رفع تقييم الخدمة في نماذج الجامعة (مكتمل)</span>
                    </div>
                  )}

                  {/* Direct Leader Approval / Rejection Buttons inside the Chat Thread */}
                  {!isReadOnly && ticket.status === 'pending_evaluation' && (
                    <div className="pt-2 border-t border-slate-100 flex flex-col gap-2.5">
                      <span className="font-bold text-purple-900">
                        قام الفني بإغلاق البلاغ وإرفاق النتيجة — يلزم رفع تقييم الخدمة ثم الاعتماد:
                      </span>

                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-2.5 flex flex-col gap-2">
                        <a
                          href={KSU_SERVICE_EVALUATION_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold text-[11px] flex items-center justify-center gap-1.5 transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>فتح رابط رفع تقييم الخدمة (forms.ksu.edu.sa)</span>
                        </a>

                        <label className="flex items-start gap-2 bg-white border border-blue-200 rounded-lg p-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={chatKsuConfirmed}
                            onChange={(e) => setChatKsuConfirmed(e.target.checked)}
                            className="mt-0.5 rounded border-slate-400"
                          />
                          <span className="text-[11px] font-bold text-slate-900 leading-snug">
                            أؤكد أنه تم رفع تقييم الخدمة بالرابط برقم البلاغ وبحالة (مكتمل)
                          </span>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isSendingChat || !chatKsuConfirmed}
                          onClick={handleQuickApproveInThread}
                          className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold flex items-center justify-center gap-1.5 shadow-xs"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>اعتماد الإصلاح</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSendingChat}
                          onClick={() => setShowRejectInput(!showRejectInput)}
                          className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center justify-center gap-1.5 shadow-xs"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>رفض وإعادة فتح</span>
                        </button>
                      </div>

                      {showRejectInput && (
                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            value={quickRejectReason}
                            onChange={(e) => setQuickRejectReason(e.target.value)}
                            placeholder="اكتب سبب الرفض لإعادة فتح البلاغ للفني..."
                            className="flex-1 bg-rose-50 border border-rose-300 rounded-xl px-3 py-2 text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={handleQuickRejectInThread}
                            className="px-3 py-2 bg-rose-700 text-white rounded-xl font-bold shrink-0"
                          >
                            تأكيد الرفض
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Chronological Chat / Updates Thread */}
              {historyList.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-xs bg-white rounded-2xl border border-slate-200">
                  لا توجد رسائل أو بلاغات سابقة في سجل هذا المرفق حتى الآن.
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {historyList.map((ev) => {
                    const dateStr = formatStandardDate(ev.timestamp, true);

                    const isTech = ev.actorRole === 'maintenance' || ev.actorRole === 'cleaning';

                    const getActionLabel = () => {
                      switch (ev.action) {
                        case 'maximo_registered':
                          return {
                            text: 'تسجيل رقم ومرفق ماكسمو',
                            cls: 'bg-blue-100 text-blue-800',
                          };
                        case 'maintenance_closed':
                          return {
                            text: 'إتمام المعالجة وإرفاق صورة الإصلاح',
                            cls: 'bg-purple-100 text-purple-800',
                          };
                        case 'leader_verified':
                          return {
                            text: 'اعتماد الإصلاح من رائد المبنى',
                            cls: 'bg-emerald-100 text-emerald-800',
                          };
                        case 'leader_rejected_reopened':
                          return {
                            text: 'رفض الإصلاح وإعادة فتح البلاغ',
                            cls: 'bg-rose-100 text-rose-800',
                          };
                        case 'chat_message':
                          return {
                            text: 'رسالة متابعة وتحديث',
                            cls: 'bg-slate-200 text-slate-800',
                          };
                        default:
                          return {
                            text:
                              ev.status === 'operational'
                                ? 'فحص ميداني: سليم'
                                : ev.status === 'needs_maintenance'
                                ? 'فتح بلاغ: يحتاج معالجة'
                                : 'فتح بلاغ طارئ: عاطل',
                            cls:
                              ev.status === 'operational'
                                ? 'bg-emerald-50 text-emerald-700'
                                : ev.status === 'needs_maintenance'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800',
                          };
                      }
                    };

                    const badge = getActionLabel();

                    return (
                      <div
                        key={ev.id}
                        className={`rounded-2xl border p-3 text-xs flex flex-col gap-2 shadow-2xs ${
                          isTech
                            ? 'bg-emerald-50/60 border-emerald-200 mr-4'
                            : 'bg-white border-slate-200 ml-4'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${badge.cls}`}>
                            {badge.text}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">{dateStr}</span>
                        </div>

                        <div className="text-[11px] text-slate-600 flex items-center justify-between">
                          <span>
                            المرسل: <strong>{ev.actorName}</strong>
                          </span>
                          <div className="flex items-center gap-2">
                            {ev.maximoNumber && (
                              <span className="font-mono font-bold text-blue-700">
                                ماكسمو #{ev.maximoNumber}
                              </span>
                            )}
                            {sanitizeSafeHttpUrl(ev.maximoUrl) && (
                              <a
                                href={sanitizeSafeHttpUrl(ev.maximoUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[10px] font-bold text-blue-600 underline inline-flex items-center gap-0.5"
                              >
                                <ExternalLink className="w-2.5 h-2.5" />
                                <span>الرابط</span>
                              </a>
                            )}
                          </div>
                        </div>

                        {ev.evaluationRating && (
                          <div className="flex items-center gap-1 text-amber-500 font-bold text-[11px]">
                            <Star className="w-3.5 h-3.5 fill-amber-400" />
                            <span>تقييم الخدمة: {ev.evaluationRating} / 5</span>
                          </div>
                        )}

                        {ev.defects && ev.defects.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {ev.defects.map((dId) => {
                              const t = DEFECT_TAGS.find((x) => x.id === dId);
                              return (
                                <span
                                  key={dId}
                                  className="text-[10px] bg-slate-100 border border-slate-200 px-2 py-0.5 rounded font-bold text-slate-800"
                                >
                                  {t ? `${t.labelAr} • ${t.labelEn}` : dId}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {ev.notes && (
                          <p className="text-slate-800 bg-slate-50 p-2 rounded-xl border border-slate-200/80">
                            {ev.notes}
                          </p>
                        )}

                        {(ev.hasMedia || (ev.media && ev.media.length > 0)) && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {ev.media && ev.media.length > 0 ? (
                              ev.media.map((m, idx) => (
                                <OnDemandPhotoSlot
                                  key={m.id || idx}
                                  loadedUrl={m.url}
                                  mediaType={m.type || 'image'}
                                  badgeLabel={`مرفق #${idx + 1}`}
                                  badgeTone="blue"
                                  sizeClass="w-16 h-16"
                                  onClick={() =>
                                    setPreviewGallery({
                                      items: (ev.media || []).map((em, i) => ({
                                        url: em.url,
                                        type: em.type || 'image',
                                        name: em.name,
                                        label: `مرفق المحادثة (#${i + 1})`,
                                      })),
                                      initialIndex: idx,
                                      title: `توثيق ${template.nameAr} (#${fixtureIndex})`,
                                    })
                                  }
                                />
                              ))
                            ) : (
                              (ev.mediaMeta && ev.mediaMeta.length > 0
                                ? ev.mediaMeta
                                : [{ id: 'ev_0', type: 'image' as const }]
                              ).map((meta, idx, arr) => (
                                <OnDemandPhotoSlot
                                  key={meta.id || idx}
                                  loadedUrl={loadedVault?.historyMediaById?.[ev.id]?.[idx]?.url}
                                  mediaType={meta.type || 'image'}
                                  badgeLabel={arr.length > 1 ? `مرفق #${idx + 1}` : 'مرفق محادثة'}
                                  badgeTone="blue"
                                  sizeClass="w-20 h-20"
                                  isLoading={isLoadingOnDemandMedia}
                                  onClick={() => handleFetchAndPreviewMedia('chat', idx, ev.id)}
                                />
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Chat Input Bar to post updates/photos in the facility's thread */}
            {!isReadOnly && (
              <form
                onSubmit={handleSendChatMessage}
                className="p-3 bg-white border-t border-slate-200 flex flex-col gap-2"
              >
                {chatPhotoBase64 && (
                  <div className="flex items-center gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-200 self-start">
                    <img
                      src={chatPhotoBase64}
                      alt=""
                      className="w-12 h-12 rounded-lg object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setChatPhotoBase64(undefined)}
                      className="text-xs text-rose-600 font-bold px-2"
                    >
                      حذف الصورة
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <label
                    className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer shrink-0"
                    title="إرفاق صورة في محادثة المرفق"
                  >
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleChatPhotoSelect}
                      className="hidden"
                      disabled={isProcessingMedia || isSendingChat}
                    />
                    <ImageIcon className="w-4 h-4 text-blue-600" />
                  </label>

                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="أضف رسالة أو تحديثاً في سجل محادثة هذا المرفق..."
                    className="flex-1 bg-slate-100 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:bg-white focus:outline-none"
                  />

                  <button
                    type="submit"
                    disabled={isSendingChat || (!chatText.trim() && !chatPhotoBase64)}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>إرسال</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Full-Screen Multi-Photo Gallery Lightbox */}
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
