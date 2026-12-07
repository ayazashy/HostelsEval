// ============================================================================
// لوحة تحكم المشرف العام (Light Mode)
// تقييم ومتابعة مرافق مباني الإسكان الطلابي
// ============================================================================

import React, { useState } from 'react';
import {
  AdminFeatureFlags,
  AuditLogEntry,
  BuildingLeaderAuth,
  FixtureEvaluation,
  PlatformFeedbackTicket,
  ReportAllowedRole,
  SiteMaintenanceConfig,
  SiteUserRole,
} from '../../types/hostel';
import { DEFAULT_REPORT_ALLOWED_ROLES } from '../../utils/reportEngine';
import {
  BUILDING_LEADER_ACCOUNTS,
  saveFeatureFlags,
  getAuditLogs,
  logAuditEvent,
  impersonateBuildingLeader,
  getAdminVaultSession,
  getAdminVisibleCredentials,
  saveAdminImportedCredentials,
  fetchAdminCredentialsFromCloud,
  syncAdminCredentialsToCloud,
  fetchAuthAttemptsFromCloud,
  unlockAuthAttemptInCloud,
  PrivateCredentialsBundle,
} from '../../services/authService';
import { AuthAttemptRecord } from '../../services/dataConnector';
import {
  testFirebaseCloudConnection,
  syncAllEvaluationsToFirestore,
  performHiddenVaultHandshake,
  initializeCloudSecretDocument,
  getLocalCacheCount,
  getAllCachedEvaluations,
  fetchSiteMaintenanceConfig,
  saveSiteMaintenanceConfigToCloud,
  fetchAuditLogsFromCloud,
  CloudConnectionTestResult,
  SyncBatchResult,
} from '../../services/firestoreService';
import {
  DEFAULT_SITE_MAINTENANCE_CONFIG,
  computeMaintenanceRemaining,
} from '../../utils/maintenanceGate';
import { SUPABASE_URL } from '../../services/dataConnector';
import { formatStandardDate } from '../../utils/imageCompressor';
import {
  loadActiveFacilityCategories,
} from '../../config/facilityTemplates';
import {
  Sliders,
  Users,
  History,
  Copy,
  Check,
  UserCheck,
  Power,
  Camera,
  Boxes,
  FileText,
  Eye,
  RefreshCw,
  Layers,
  Cloud,
  CheckCircle2,
  AlertTriangle,
  Database,
  KeyRound,
  ShieldAlert,
  ArrowUpRight,
  Building2,
  Map,
  HardDriveDownload,
  Lock,
  Globe,
  Circle,
  Wrench,
  Calendar,
  MessageSquarePlus,
} from 'lucide-react';
import { BuildingStructureEditor } from './BuildingStructureEditor';
import { CampusMapEditor } from './CampusMapEditor';
import { DataManagementTab } from './DataManagementTab';
import { FacilityCustomizationManager } from './FacilityCustomizationManager';
import { PlatformFeedbackTab } from './PlatformFeedbackTab';
import {
  fetchPlatformFeedbackTickets,
  subscribeToPlatformFeedback,
} from '../../services/feedbackService';

interface AdminPanelProps {
  featureFlags: AdminFeatureFlags;
  onUpdateFeatureFlags: (flags: AdminFeatureFlags) => void;
  onImpersonateLeader: (auth: BuildingLeaderAuth) => void;
  onBackToDashboard: () => void;
  allEvaluations?: FixtureEvaluation[];
  onRefreshEvaluations?: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  featureFlags,
  onUpdateFeatureFlags,
  onImpersonateLeader,
  onBackToDashboard,
  allEvaluations = [],
  onRefreshEvaluations,
}) => {
  const [activeTab, setActiveTab] = useState<
    | 'features'
    | 'architecture'
    | 'campus_map'
    | 'data_management'
    | 'leaders'
    | 'facilities'
    | 'feedback'
    | 'cloud'
    | 'logs'
  >('features');
  const [feedbackTickets, setFeedbackTickets] = useState<PlatformFeedbackTicket[]>([]);
  const [isLoadingFeedback, setIsLoadingFeedback] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>(getAuditLogs());
  const [searchLeader, setSearchLeader] = useState('');

  // Supabase Cloud & Secret Vault States
  const [cloudTestResult, setCloudTestResult] = useState<CloudConnectionTestResult | null>(null);
  const [isTestingCloud, setIsTestingCloud] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncSummary, setSyncSummary] = useState<SyncBatchResult | null>(null);
  const [handshakeStatus, setHandshakeStatus] = useState<{
    tested: boolean;
    success: boolean;
    collection: string;
    secretKeyMasked: string;
    error?: string;
    timestamp?: string;
  } | null>(null);
  const vaultSession = getAdminVaultSession();

  const handleTestCloudConnection = async () => {
    setIsTestingCloud(true);
    try {
      const res = await testFirebaseCloudConnection();
      setCloudTestResult(res);
    } catch (err: any) {
      setCloudTestResult({
        canRead: false,
        canWrite: false,
        remoteDocsCount: 0,
        readError: err?.message || 'فشل الاتصال بـ Supabase',
        latencyMs: 0,
      });
    } finally {
      setIsTestingCloud(false);
    }
  };

  const handleTriggerHandshake = async () => {
    const vault = getAdminVaultSession();
    const targetTable = 'system_config';

    if (!vault) {
      setHandshakeStatus({
        tested: true,
        success: false,
        collection: targetTable,
        secretKeyMasked: 'غير مصرح',
        error: 'يجب تسجيل الدخول كمشرف للتحقق من الجلسة',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const res = await performHiddenVaultHandshake('', targetTable);
    setHandshakeStatus({
      tested: true,
      success: res.success,
      collection: targetTable,
      secretKeyMasked: 'JWT Auth (Verified)',
      error: res.error,
      timestamp: res.timestamp,
    });
  };

  const handleSyncAllToFirestore = async () => {
    setIsSyncingAll(true);
    setSyncSummary(null);
    try {
      const items = allEvaluations && allEvaluations.length > 0 ? allEvaluations : getAllCachedEvaluations();
      const res = await syncAllEvaluationsToFirestore(items);
      setSyncSummary(res);
      logAuditEvent({
        actorName: 'المشرف العام',
        actorRole: 'admin',
        buildingId: 'ALL',
        action: 'cloud_sync',
        details: `مزامنة سحابية: تم رفع ${res.synced} تقييم بنجاح إلى Supabase من أصل ${res.total}`,
      });
      setLogs(getAuditLogs());
      if (onRefreshEvaluations) {
        onRefreshEvaluations();
      }
    } catch (err: any) {
      setSyncSummary({
        total: 0,
        synced: 0,
        failed: 0,
        firstError: err?.message,
      });
    } finally {
      setIsSyncingAll(false);
      handleTestCloudConnection();
    }
  };

  const [isInitializingSecretDoc, setIsInitializingSecretDoc] = useState(false);
  const [secretDocInitStatus, setSecretDocInitStatus] = useState<string | null>(null);

  const handleInitializeSecretDoc = async () => {
    setIsInitializingSecretDoc(true);
    setSecretDocInitStatus(null);
    try {
      const res = await initializeCloudSecretDocument();
      if (res.success) {
        setSecretDocInitStatus('تم التحقق من بوابة الأمان السحابية (RLS Write Gate) في Supabase بنجاح');
      } else {
        setSecretDocInitStatus(`تعذر التحقق (${res.code || 'خطأ'}): ${res.error}`);
      }
    } catch (err: any) {
      setSecretDocInitStatus(`خطأ: ${err?.message}`);
    } finally {
      setIsInitializingSecretDoc(false);
    }
  };

  const [customFacilityBuildingId, setCustomFacilityBuildingId] = useState<string>('B05');

  const [siteMaintenanceDraft, setSiteMaintenanceDraft] = useState<SiteMaintenanceConfig>(
    DEFAULT_SITE_MAINTENANCE_CONFIG
  );
  const [isSavingMaintenance, setIsSavingMaintenance] = useState(false);
  const [maintenanceSaveMsg, setMaintenanceSaveMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  React.useEffect(() => {
    const handleLogsUpdate = () => setLogs(getAuditLogs());
    const handleMaintenanceUpdate = (e: any) => {
      if (e?.detail && typeof e.detail === 'object') {
        setSiteMaintenanceDraft(e.detail as SiteMaintenanceConfig);
      }
    };
    window.addEventListener('hostels_audit_logs_updated', handleLogsUpdate);
    window.addEventListener('hostels_site_maintenance_updated', handleMaintenanceUpdate);

    fetchSiteMaintenanceConfig().then((cfg) => {
      setSiteMaintenanceDraft(cfg);
    });

    return () => {
      window.removeEventListener('hostels_audit_logs_updated', handleLogsUpdate);
      window.removeEventListener('hostels_site_maintenance_updated', handleMaintenanceUpdate);
    };
  }, []);

  const toggleAllowedMaintenanceRole = (role: SiteUserRole) => {
    if (role === 'admin') return;
    setSiteMaintenanceDraft((prev) => {
      const hasRole = prev.allowedRoles.includes(role);
      const nextRoles = hasRole
        ? prev.allowedRoles.filter((r) => r !== role)
        : [...prev.allowedRoles, role];
      return {
        ...prev,
        allowedRoles: Array.from(new Set<SiteUserRole>(['admin', ...nextRoles])),
      };
    });
  };

  const handleSaveSiteMaintenance = async () => {
    setIsSavingMaintenance(true);
    setMaintenanceSaveMsg(null);
    try {
      const payload: SiteMaintenanceConfig = {
        ...siteMaintenanceDraft,
        allowedRoles: Array.from(
          new Set<SiteUserRole>(['admin', ...(siteMaintenanceDraft.allowedRoles || [])])
        ),
        updatedBy: 'المشرف العام',
      };
      const res = await saveSiteMaintenanceConfigToCloud(payload);
      if (res.success) {
        setMaintenanceSaveMsg({
          ok: true,
          text: payload.enabled
            ? 'تم حفظ وتفعيل وضع الصيانة على السحابة بنجاح'
            : 'تم حفظ الإعدادات وإعادة فتح الموقع للمستخدمين',
        });
        logAuditEvent({
          actorName: 'المشرف العام',
          actorRole: 'admin',
          buildingId: 'ALL',
          action: 'feature_toggled',
          details: payload.enabled
            ? `تفعيل وضع الصيانة وإغلاق الموقع (المصرح لهم: ${payload.allowedRoles.join(', ')}${payload.expectedEndDate ? ` • متوقع الانتهاء: ${payload.expectedEndDate}` : ''})`
            : 'تعطيل وضع الصيانة وإعادة فتح الموقع للجميع',
        });
        setLogs(getAuditLogs());
      } else {
        setMaintenanceSaveMsg({
          ok: false,
          text: `تعذر الحفظ في Supabase: ${res.cloudError || res.code || 'خطأ غير معروف'}`,
        });
      }
    } catch (err: any) {
      setMaintenanceSaveMsg({
        ok: false,
        text: err?.message || 'تعذر حفظ إعدادات الصيانة',
      });
    } finally {
      setIsSavingMaintenance(false);
    }
  };

  const toggleFeature = (
    key:
      | 'enable3DTwin'
      | 'enableLeaderAudits'
      | 'enablePhotoCapture'
      | 'enableOfficialReports'
      | 'enablePublicView'
      | 'requireMaintenanceClosurePhoto'
  ) => {
    const nextFlags = {
      ...featureFlags,
      [key]: !featureFlags[key],
    };
    onUpdateFeatureFlags(nextFlags);
    saveFeatureFlags(nextFlags);
    setLogs(getAuditLogs());
  };

  const toggleReportAllowedRole = (role: ReportAllowedRole) => {
    const current = Array.isArray(featureFlags.officialReportAllowedRoles)
      ? featureFlags.officialReportAllowedRoles
      : DEFAULT_REPORT_ALLOWED_ROLES;
    const exists = current.includes(role);
    const nextRoles = exists ? current.filter((r) => r !== role) : [...current, role];
    const nextFlags: AdminFeatureFlags = {
      ...featureFlags,
      officialReportAllowedRoles: nextRoles,
    };
    onUpdateFeatureFlags(nextFlags);
    saveFeatureFlags(nextFlags);
    setLogs(getAuditLogs());
  };

  const handleCopy = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const handleImpersonate = (buildingId: string) => {
    const authData = impersonateBuildingLeader(buildingId);
    onImpersonateLeader(authData);
  };

  const filteredLeaders = BUILDING_LEADER_ACCOUNTS.filter(
    (acc) =>
      acc.buildingId.toLowerCase().includes(searchLeader.toLowerCase()) ||
      acc.buildingNameAr.includes(searchLeader)
  );

  const [adminCreds, setAdminCreds] = useState<PrivateCredentialsBundle | null>(() =>
    getAdminVisibleCredentials()
  );
  const [cloudCredSyncStatus, setCloudCredSyncStatus] = useState<string | null>(null);
  const [isLoadingCloudCreds, setIsLoadingCloudCreds] = useState(false);
  const [authAttempts, setAuthAttempts] = useState<AuthAttemptRecord[]>([]);
  const [isLoadingAttempts, setIsLoadingAttempts] = useState(false);

  const loadCloudSecurityOverview = async () => {
    setIsLoadingCloudCreds(true);
    setIsLoadingAttempts(true);
    try {
      const [credRes, attemptsRes] = await Promise.all([
        fetchAdminCredentialsFromCloud(),
        fetchAuthAttemptsFromCloud(),
      ]);
      if (credRes.success && credRes.credentials) {
        const hasAnyCloudCreds =
          Boolean(credRes.credentials.maintenance) ||
          Boolean(credRes.credentials.cleaning) ||
          Boolean(credRes.credentials.viewer) ||
          Object.keys(credRes.credentials.leaders || {}).length > 0;
        if (hasAnyCloudCreds) {
          setAdminCreds(credRes.credentials);
        }
      }
      setAuthAttempts(attemptsRes);
    } finally {
      setIsLoadingCloudCreds(false);
      setIsLoadingAttempts(false);
    }
  };

  const loadFeedbackTickets = async () => {
    setIsLoadingFeedback(true);
    try {
      const list = await fetchPlatformFeedbackTickets();
      setFeedbackTickets(list);
    } finally {
      setIsLoadingFeedback(false);
    }
  };

  React.useEffect(() => {
    loadCloudSecurityOverview();
    loadFeedbackTickets();
    const unsubFeedback = subscribeToPlatformFeedback(() => {
      loadFeedbackTickets();
    });
    return () => {
      unsubFeedback();
    };
  }, []);

  const handleImportCredsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCloudCredSyncStatus(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as PrivateCredentialsBundle;
      saveAdminImportedCredentials(parsed);
      setAdminCreds(parsed);
      const syncRes = await syncAdminCredentialsToCloud(parsed);
      if (syncRes.success) {
        setCloudCredSyncStatus(
          `تم حفظ ومطابقة ${syncRes.updated || 0} كود دخول بأمان داخل private.auth_credentials في Supabase${
            syncRes.skippedMismatch ? ` (تم استبعاد ${syncRes.skippedMismatch} كود غير مطابق)` : ''
          }`
        );
      } else {
        setCloudCredSyncStatus(`تم العرض محلياً فقط (${syncRes.error || 'تعذر الرفع للسحابة'})`);
      }
    } catch {
      alert('تعذر قراءة ملف الأكواد المحلي (credentials.local.json)');
    } finally {
      e.target.value = '';
    }
  };

  const handleSyncVisibleCredsToCloud = async () => {
    if (!adminCreds) return;
    setIsLoadingCloudCreds(true);
    setCloudCredSyncStatus(null);
    try {
      const syncRes = await syncAdminCredentialsToCloud(adminCreds);
      if (syncRes.success) {
        setCloudCredSyncStatus(
          `تمت مزامنة ${syncRes.updated || 0} كود دخول إلى خادم Supabase (محمية للمشرف فقط)`
        );
      } else {
        setCloudCredSyncStatus(`تعذر الحفظ في Supabase: ${syncRes.error}`);
      }
    } finally {
      setIsLoadingCloudCreds(false);
    }
  };

  const handleUnlockAttempt = async (attemptKey: string) => {
    const ok = await unlockAuthAttemptInCloud(attemptKey);
    if (ok) {
      const updated = await fetchAuthAttemptsFromCloud();
      setAuthAttempts(updated);
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-6xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200 p-5 rounded-2xl shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">لوحة تحكم المشرف العام</h1>
            <p className="text-xs text-slate-500">
              إدارة الصلاحيات والميزات، إدارة المرافق، حسابات رواد المباني، وسجل الرقابة
            </p>
          </div>
        </div>

        <button
          onClick={onBackToDashboard}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition shadow-sm"
        >
          العودة للمباني السكنية
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab('features')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'features'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Power className="w-4 h-4" />
          <span>
            تفعيل وتعطيل الميزات (
            {
              Object.values(featureFlags).filter(
                (v) => typeof v === 'boolean' && v
              ).length
            }
            /{Object.values(featureFlags).filter((v) => typeof v === 'boolean').length})
          </span>
        </button>

        <button
          onClick={() => setActiveTab('architecture')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'architecture'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Building2 className="w-4 h-4 text-indigo-500" />
          <span>هيكل الأدوار والأبراج</span>
        </button>

        <button
          onClick={() => setActiveTab('campus_map')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'campus_map'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Map className="w-4 h-4 text-emerald-500" />
          <span>مخطط الحرم وخريطة 3D</span>
        </button>

        <button
          onClick={() => setActiveTab('data_management')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'data_management'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Database className="w-4 h-4 text-blue-500" />
          <span>إدارة البيانات والتصدير</span>
        </button>

        <button
          onClick={() => setActiveTab('facilities')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'facilities'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Layers className="w-4 h-4 text-blue-400" />
          <span>إدارة المرافق والخدمات</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('leaders');
            loadCloudSecurityOverview();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'leaders'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>سجل رواد المباني (34 مبنى)</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('feedback');
            loadFeedbackTickets();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'feedback'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <MessageSquarePlus className="w-4 h-4 text-rose-500" />
          <span>الدعم والمقترحات ({feedbackTickets.length})</span>
          {feedbackTickets.filter((t) => t.hasUnreadUserReply || t.status === 'new').length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-mono">
              {feedbackTickets.filter((t) => t.hasUnreadUserReply || t.status === 'new').length}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            setActiveTab('cloud');
            handleTestCloudConnection();
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'cloud'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Cloud className="w-4 h-4 text-sky-400" />
          <span>الربط السحابي (Supabase)</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('logs');
            setLogs(getAuditLogs());
            fetchAuditLogsFromCloud()
              .then(() => setLogs(getAuditLogs()))
              .catch(() => {});
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
            activeTab === 'logs'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4" />
          <span>سجل العمليات ({logs.length})</span>
        </button>
      </div>

      {/* TAB 1: Features */}
      {activeTab === 'features' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Site Maintenance Gate Control Card */}
          <div className="md:col-span-2 bg-white border border-slate-200 p-5 rounded-2xl shadow-sm flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    siteMaintenanceDraft.enabled
                      ? 'bg-amber-100 text-amber-700 border border-amber-300'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">وضع الصيانة وإغلاق الموقع</h3>
                  <p className="text-[11px] text-slate-500">
                    يتحقق من أول طلب خفيف قبل تحميل أي بيانات لحماية الزوار وتقييد الوصول للفئات المصرح لها فقط
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setSiteMaintenanceDraft((prev) => ({ ...prev, enabled: !prev.enabled }))
                }
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 self-start sm:self-auto ${
                  siteMaintenanceDraft.enabled
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                }`}
              >
                {siteMaintenanceDraft.enabled ? (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-700" />
                    <span>مفعّل — الموقع مغلق للصيانة</span>
                  </>
                ) : (
                  <>
                    <Globe className="w-3.5 h-3.5 text-emerald-600" />
                    <span>معطّل — الموقع مفتوح</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Expected completion date & custom note */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    <span>تاريخ الانتهاء المتوقع من الصيانة</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      dir="ltr"
                      value={siteMaintenanceDraft.expectedEndDate || ''}
                      onChange={(e) =>
                        setSiteMaintenanceDraft((prev) => ({
                          ...prev,
                          expectedEndDate: e.target.value,
                        }))
                      }
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                    {(() => {
                      const rem = computeMaintenanceRemaining(
                        siteMaintenanceDraft.expectedEndDate
                      );
                      if (!rem.hasTarget) return null;
                      return (
                        <span className="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
                          <span className="font-mono" dir="ltr">
                            {rem.formattedDate}
                          </span>{' '}
                          — {rem.summaryAr}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    ملاحظة للمستخدمين (اختياري)
                  </label>
                  <input
                    type="text"
                    value={siteMaintenanceDraft.messageAr || ''}
                    onChange={(e) =>
                      setSiteMaintenanceDraft((prev) => ({
                        ...prev,
                        messageAr: e.target.value,
                      }))
                    }
                    placeholder="مثال: جاري استكمال نقل ومطابقة البيانات السحابية..."
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              {/* Allowed roles checklist */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-bold text-slate-700">
                  الفئات المصرح لها بالدخول أثناء وضع الصيانة:
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { role: 'admin', label: 'المشرف العام' },
                      { role: 'building_leader', label: 'رواد المباني' },
                      { role: 'maintenance', label: 'فريق الصيانة' },
                      { role: 'cleaning', label: 'فريق النظافة والخدمات' },
                      { role: 'viewer', label: 'مستعرض المؤشرات' },
                      { role: 'public', label: 'الزوار العامون' },
                    ] as Array<{ role: SiteUserRole; label: string }>
                  ).map(({ role, label }) => {
                    const isLockedAdmin = role === 'admin';
                    const checked =
                      isLockedAdmin || siteMaintenanceDraft.allowedRoles.includes(role);
                    return (
                      <label
                        key={role}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs font-bold transition ${
                          isLockedAdmin
                            ? 'bg-slate-900 text-white border-slate-900 cursor-not-allowed'
                            : checked
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-300 cursor-pointer'
                            : 'bg-slate-50 text-slate-600 border-slate-200 cursor-pointer hover:bg-slate-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isLockedAdmin}
                          onChange={() => toggleAllowedMaintenanceRole(role)}
                          className="rounded accent-emerald-600"
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="text-xs">
                {maintenanceSaveMsg && (
                  <span
                    className={`font-bold flex items-center gap-1.5 ${
                      maintenanceSaveMsg.ok ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {maintenanceSaveMsg.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{maintenanceSaveMsg.text}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveSiteMaintenance}
                disabled={isSavingMaintenance}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold transition flex items-center gap-2 self-start sm:self-auto shadow-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSavingMaintenance ? 'animate-spin' : ''}`} />
                <span>{isSavingMaintenance ? 'جاري الحفظ...' : 'حفظ وتطبيق وضع الصيانة'}</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 p-4 rounded-2xl flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-700">
                <Boxes className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">المجسم المعماري 3D</h3>
                <p className="text-[11px] text-slate-500">عرض نموذج الأجنحة الـ 4 والمسح اللوني</p>
              </div>
            </div>
            <button
              onClick={() => toggleFeature('enable3DTwin')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                featureFlags.enable3DTwin
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {featureFlags.enable3DTwin ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مفعّل</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-slate-400" />
                  <span>معطّل</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-white border border-slate-200 p-4 rounded-2xl flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-700">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">استمارة فحص رواد المباني</h3>
                <p className="text-[11px] text-slate-500">السماح لرواد المباني بإدخال وتعديل التقييمات</p>
              </div>
            </div>
            <button
              onClick={() => toggleFeature('enableLeaderAudits')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                featureFlags.enableLeaderAudits
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {featureFlags.enableLeaderAudits ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مفعّل</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-slate-400" />
                  <span>معطّل</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-white border border-slate-200 p-4 rounded-2xl flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-700">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">رفع الصور وضغط الكاميرا</h3>
                <p className="text-[11px] text-slate-500">إتاحة التقاط ورفع صور التوثيق الميداني</p>
              </div>
            </div>
            <button
              onClick={() => toggleFeature('enablePhotoCapture')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                featureFlags.enablePhotoCapture
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {featureFlags.enablePhotoCapture ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مفعّل</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-slate-400" />
                  <span>معطّل</span>
                </>
              )}
            </button>
          </div>

          <div className="md:col-span-2 bg-white border border-slate-200 p-4 sm:p-5 rounded-2xl flex flex-col gap-3.5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center text-rose-700 shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    إتاحة وصلاحيات التقارير الرسمية الشاملة
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    المشرف العام يحتفظ دائماً بصلاحية استخدام التقارير حتى عند تعطيلها عن باقي الفئات
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleFeature('enableOfficialReports')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 self-start sm:self-auto ${
                  featureFlags.enableOfficialReports
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                    : 'bg-slate-100 text-slate-700 border border-slate-300'
                }`}
              >
                {featureFlags.enableOfficialReports ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>مفعّل للفئات المحددة</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-slate-600" />
                    <span>مقتصر على المشرف العام فقط</span>
                  </>
                )}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <span className="text-[11px] font-bold text-slate-700 block">
                تحديد الفئات المسموح لها باستخدام استوديو التقارير (عند التفعيل):
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="flex items-center gap-2 p-2.5 rounded-xl border bg-slate-900 text-white border-slate-900 text-xs font-bold">
                  <input type="checkbox" checked disabled />
                  <span>المشرف العام (دائماً)</span>
                </div>
                {(
                  [
                    { role: 'building_leader', label: 'رواد المباني' },
                    { role: 'viewer', label: 'متابعو المؤشرات' },
                    { role: 'maintenance', label: 'فريق الصيانة' },
                    { role: 'cleaning', label: 'النظافة والآفات' },
                  ] as Array<{ role: ReportAllowedRole; label: string }>
                ).map(({ role, label }) => {
                  const activeRoles = Array.isArray(featureFlags.officialReportAllowedRoles)
                    ? featureFlags.officialReportAllowedRoles
                    : DEFAULT_REPORT_ALLOWED_ROLES;
                  const checked = activeRoles.includes(role);
                  return (
                    <label
                      key={role}
                      className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs font-bold transition ${
                        !featureFlags.enableOfficialReports
                          ? 'opacity-50 bg-slate-50 text-slate-500 border-slate-200 cursor-not-allowed'
                          : checked
                          ? 'bg-blue-50 text-blue-900 border-blue-300 cursor-pointer'
                          : 'bg-slate-50 text-slate-600 border-slate-200 cursor-pointer hover:bg-slate-100'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!featureFlags.enableOfficialReports}
                        onChange={() => toggleReportAllowedRole(role)}
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 p-4 rounded-2xl flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-700">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  إلزام الصيانة بصورة بعد الإصلاح
                </h3>
                <p className="text-[11px] text-slate-500">
                  اشترط إرفاق صورة توثيقية بعد الإصلاح قبل السماح بإغلاق البلاغ
                </p>
              </div>
            </div>
            <button
              onClick={() => toggleFeature('requireMaintenanceClosurePhoto')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                featureFlags.requireMaintenanceClosurePhoto
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {featureFlags.requireMaintenanceClosurePhoto ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مفعّل (إلزامي)</span>
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-slate-400" />
                  <span>معطّل (اختياري)</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-white border border-slate-200 p-4 rounded-2xl flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700">
                <Eye className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">العرض العام (Public View)</h3>
                <p className="text-[11px] text-slate-500">
                  عند التعطيل يظل النظام مقفلاً برمز سري
                </p>
              </div>
            </div>
            <button
              onClick={() => toggleFeature('enablePublicView')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                featureFlags.enablePublicView
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-slate-100 text-slate-600 border border-slate-300'
              }`}
            >
              {featureFlags.enablePublicView ? (
                <>
                  <Globe className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مفتوح</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  <span>مغلق ومحمي</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Facilities & Fixtures Management (Full Per-Building & Global Editor) */}
      {activeTab === 'facilities' && (
        <FacilityCustomizationManager initialBuildingId={customFacilityBuildingId} />
      )}

      {/* TAB 3: Leaders & Staff Passwords */}
      {activeTab === 'leaders' && (
        <div className="flex flex-col gap-4">
          {/* Staff Portals Credentials (Maintenance + Cleaning & Pest Control) */}
          <div className="bg-slate-900 text-white rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-400" />
                  <span>أكواد دخول فرق الصيانة والنظافة وجميع رواد المباني (خاصة بالمشرف)</span>
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  تُحفظ وتُقرأ هذه الأكواد بأمان من خادم Supabase للمشرف العام فقط دون كشفها في المستودع العام.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadCloudSecurityOverview}
                  disabled={isLoadingCloudCreds}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCloudCreds ? 'animate-spin' : ''}`} />
                  <span>تحديث من Supabase</span>
                </button>
                {adminCreds && (
                  <button
                    type="button"
                    onClick={handleSyncVisibleCredsToCloud}
                    disabled={isLoadingCloudCreds}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>حفظ في Supabase</span>
                  </button>
                )}
                <label className="cursor-pointer px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-bold transition shrink-0">
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportCredsFile}
                    className="hidden"
                  />
                  <span>استيراد credentials.local.json</span>
                </label>
              </div>
            </div>

            {cloudCredSyncStatus && (
              <div className="p-2.5 rounded-xl bg-white/10 border border-white/20 text-xs font-bold text-emerald-300">
                {cloudCredSyncStatus}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-white/10 border border-white/15 rounded-xl p-3 flex items-center justify-between">
                <div>
                  <span className="text-emerald-300 font-bold block">بوابة الصيانة المكثفة وماكسمو (4 أقسام)</span>
                  <span className="font-mono text-sm font-black mt-0.5 block">
                    {adminCreds?.maintenance || 'غير محمّل محلياً'}
                  </span>
                </div>
                {adminCreds?.maintenance && (
                  <button
                    onClick={() => handleCopy(adminCreds.maintenance!)}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
                    title="نسخ كود الصيانة"
                  >
                    {copiedCode === adminCreds.maintenance ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>

              <div className="bg-white/10 border border-white/15 rounded-xl p-3 flex items-center justify-between">
                <div>
                  <span className="text-sky-300 font-bold block">بوابة النظافة ومكافحة الحشرات والقوارض</span>
                  <span className="font-mono text-sm font-black mt-0.5 block">
                    {adminCreds?.cleaning || 'غير محمّل محلياً'}
                  </span>
                </div>
                {adminCreds?.cleaning && (
                  <button
                    onClick={() => handleCopy(adminCreds.cleaning!)}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
                    title="نسخ كود النظافة والآفات"
                  >
                    {copiedCode === adminCreds.cleaning ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>

              <div className="bg-white/10 border border-white/15 rounded-xl p-3 flex items-center justify-between">
                <div>
                  <span className="text-indigo-300 font-bold block">متابعة الأداء ومؤشرات الرواد (عرض فقط - KPI)</span>
                  <span className="font-mono text-sm font-black mt-0.5 block">
                    {adminCreds?.viewer || 'غير محمّل محلياً'}
                  </span>
                </div>
                {adminCreds?.viewer && (
                  <button
                    onClick={() => handleCopy(adminCreds.viewer!)}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
                    title="نسخ كود متابعة الأداء والمؤشرات"
                  >
                    {copiedCode === adminCreds.viewer ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <input
              type="text"
              value={searchLeader}
              onChange={(e) => setSearchLeader(e.target.value)}
              placeholder="بحث برقم المبنى (مثلاً B14)..."
              className="bg-white border border-slate-300 text-slate-900 text-xs rounded-xl px-3 py-2 w-72"
            />
            <span className="text-xs text-slate-500">
              لكل مبنى كود دخول فريد ومستقل
            </span>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 font-bold">
                <tr>
                  <th className="p-3">المبنى</th>
                  <th className="p-3">اسم رائد المبنى</th>
                  <th className="p-3">كود الدخول المخصص</th>
                  <th className="p-3 text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredLeaders.map((acc) => {
                  const realCode = adminCreds?.leaders?.[acc.buildingId];
                  return (
                    <tr key={acc.buildingId} className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">
                        {acc.buildingNameAr} ({acc.buildingId})
                      </td>
                      <td className="p-3 text-slate-600">{acc.leaderName}</td>
                      <td className="p-3 font-mono">
                        <div className="inline-flex items-center gap-2 bg-slate-100 px-2.5 py-1 rounded border border-slate-200 text-slate-800">
                          <span>{realCode || '••••••••'}</span>
                          {realCode && (
                            <button
                              onClick={() => handleCopy(realCode)}
                              className="hover:text-blue-600"
                              title="نسخ الكود"
                            >
                              {copiedCode === realCode ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          onClick={() => handleImpersonate(acc.buildingId)}
                          className="px-3 py-1.5 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 rounded-xl font-bold transition inline-flex items-center gap-1.5"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>تقمص دور رائد المبنى</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Failed Login Lockout Monitor (private.auth_attempts) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    مراقب محاولات الدخول الخاطئة والحظر المؤقت (IP + الحساب)
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    يتم الحظر تلقائياً لمدة 5 دقائق بعد 8 محاولات خاطئة متتالية من نفس العنوان لنفس الحساب
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadCloudSecurityOverview}
                  disabled={isLoadingAttempts}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAttempts ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
                {authAttempts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleUnlockAttempt('*')}
                    className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition"
                  >
                    فك حظر الكل
                  </button>
                )}
              </div>
            </div>

            {authAttempts.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                لا توجد محاولات دخول خاطئة مسجلة أو حسابات محظورة حالياً.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 font-bold">
                    <tr>
                      <th className="p-2.5">المفتاح (IP : الحساب)</th>
                      <th className="p-2.5">المحاولات الفاشلة</th>
                      <th className="p-2.5">الحالة</th>
                      <th className="p-2.5">آخر محاولة</th>
                      <th className="p-2.5 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {authAttempts.map((att) => {
                      const isLocked = Boolean(
                        att.locked_until && new Date(att.locked_until).getTime() > Date.now()
                      );
                      return (
                        <tr key={att.attempt_key} className="hover:bg-slate-50">
                          <td className="p-2.5 font-mono text-slate-900" dir="ltr">
                            {att.attempt_key}
                          </td>
                          <td className="p-2.5 font-mono font-bold text-slate-800">
                            {att.failures} / 8
                          </td>
                          <td className="p-2.5">
                            {isLocked ? (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-bold text-[10px]">
                                محظور مؤقتاً
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold text-[10px]">
                                مراقب
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 font-mono text-[11px] text-slate-500">
                            {formatStandardDate(att.last_attempt_at, true)}
                          </td>
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleUnlockAttempt(att.attempt_key)}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold transition"
                            >
                              فك الحظر
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Audit Logs */}
      {activeTab === 'logs' && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500">
              سجل تفصيلي بالعمليات المسجلة
            </span>
            <button
              onClick={() => setLogs(getAuditLogs())}
              className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1 font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث السجل</span>
            </button>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
            {logs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">لا توجد عمليات مسجلة بعد.</div>
            ) : (
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 font-bold">
                  <tr>
                    <th className="p-3">التوقيت</th>
                    <th className="p-3">المستخدم</th>
                    <th className="p-3">المبنى</th>
                    <th className="p-3">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 font-mono text-[11px]">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="p-3 text-slate-500">
                        {formatStandardDate(log.timestamp, true)}
                      </td>
                      <td className="p-3 font-sans font-bold text-slate-900">
                        {log.actorName}
                        {log.actorRole === 'impersonated' && (
                          <span className="text-[9px] text-amber-600 mr-1.5">(مشرف متقمص)</span>
                        )}
                      </td>
                      <td className="p-3 text-blue-600 font-bold">{log.buildingId}</td>
                      <td className="p-3 font-sans text-slate-700">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Supabase Cloud Synchronization & RLS Gate */}
      {activeTab === 'cloud' && (
        <div className="flex flex-col gap-6">
          {/* Card 1: Cloud Connection Status */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col gap-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">حالة الربط السحابي مع Supabase PostgreSQL</h3>
                  <p className="text-xs text-slate-500 font-mono">
                    {SUPABASE_URL.replace(/^https?:\/\//, '')} • public.evaluations
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleTestCloudConnection}
                  disabled={isTestingCloud}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTestingCloud ? 'animate-spin' : ''}`} />
                  <span>{isTestingCloud ? 'جاري الفحص...' : 'فحص الاتصال بـ Supabase الآن'}</span>
                </button>

                <button
                  onClick={handleSyncAllToFirestore}
                  disabled={isSyncingAll}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
                >
                  <Cloud className={`w-3.5 h-3.5 ${isSyncingAll ? 'animate-bounce' : ''}`} />
                  <span>{isSyncingAll ? 'جاري المزامنة السحابية...' : 'مزامنة ورفع كافة البيانات إلى Supabase الآن'}</span>
                </button>
              </div>
            </div>

            {/* Status Badges */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border bg-slate-50 border-slate-200 flex flex-col gap-1">
                <span className="text-[11px] text-slate-500 font-bold">حالة الكتابة والقراءة السحابية</span>
                <div className="flex items-center gap-2 mt-1">
                  {cloudTestResult?.canWrite ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>متصل ومصرّح بالكتابة ({cloudTestResult.latencyMs}ms)</span>
                    </span>
                  ) : cloudTestResult?.canRead ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>قراءة فقط (تحقق من بوابة RLS)</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200 text-slate-700">
                      <Circle className="w-3.5 h-3.5 text-slate-500" />
                      <span>لم يتم الفحص بعد</span>
                    </span>
                  )}
                </div>
                {(cloudTestResult?.readError || cloudTestResult?.writeError) && (
                  <span className="text-[10px] font-mono text-rose-600 mt-1 break-all">
                    {cloudTestResult.writeError || cloudTestResult.readError}
                  </span>
                )}
              </div>

              <div className="p-4 rounded-xl border bg-slate-50 border-slate-200 flex flex-col gap-1">
                <span className="text-[11px] text-slate-500 font-bold">السجلات في Supabase PostgreSQL</span>
                <span className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                  {cloudTestResult ? cloudTestResult.remoteDocsCount : '—'}
                </span>
                <span className="text-[10px] text-slate-500">في جدول public.evaluations</span>
              </div>

              <div className="p-4 rounded-xl border bg-slate-50 border-slate-200 flex flex-col gap-1">
                <span className="text-[11px] text-slate-500 font-bold">التقييمات المخزنة محلياً</span>
                <span className="text-xl font-bold font-mono text-blue-600 mt-0.5">
                  {getLocalCacheCount()}
                </span>
                <span className="text-[10px] text-slate-500">جاهزة للمزامنة السحابية</span>
              </div>
            </div>

            {/* Sync Feedback Message */}
            {syncSummary && (
              <div
                className={`p-4 rounded-xl border text-xs flex flex-col gap-1 ${
                  syncSummary.failed === 0 && syncSummary.synced > 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {syncSummary.failed === 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                  )}
                  <span>
                    اكتملت المزامنة: تم رفع {syncSummary.synced} سجل إلى Supabase
                    {syncSummary.failed > 0 && ` (تعثر ${syncSummary.failed} سجل)`}
                  </span>
                </div>
                {syncSummary.firstError && (
                  <p className="font-mono text-[11px] text-rose-700 bg-white/70 p-2 rounded-lg mt-1 border border-rose-200">
                    رمز الخطأ: {syncSummary.firstError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Server-Side JWT Auth & Role-Scoped RBAC */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-violet-50 border border-violet-200 flex items-center justify-center text-violet-700">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">التحقق السحابي الصارم (Edge Auth + JWT RBAC)</h3>
                  <p className="text-xs text-slate-500">
                    جميع الأكواد محمية بالكامل في الخادم (private.auth_credentials) وتُمنح الصلاحيات عبر JWT موقّع
                  </p>
                </div>
              </div>

              <button
                onClick={handleTriggerHandshake}
                className="px-3.5 py-2 bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>اختبار مصادقة الخادم الآن</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <span className="text-slate-500 font-bold text-[11px]">دالة تحديد الصلاحية في Postgres:</span>
                <span className="font-mono font-bold text-violet-900 text-sm">
                  private.current_app_role()
                </span>
                <span className="text-[10px] text-slate-500">تعتمد حصراً على app_metadata في JWT الموقّع</span>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <span className="text-slate-500 font-bold text-[11px]">حالة الجلسة الحالية:</span>
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {vaultSession ? 'Admin JWT Active' : 'غير موثق'}
                </span>
                <span className="text-[10px] text-emerald-600 font-bold">Edge Auth Rate-Limited + Zero Client Secrets</span>
              </div>
            </div>

            {handshakeStatus && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
                  handshakeStatus.success
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {handshakeStatus.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <div>
                  {handshakeStatus.success ? (
                    <p className="font-bold">
                      تمت مصادقة جلسة المشرف عبر Edge Function وقاعدة البيانات بنجاح
                    </p>
                  ) : (
                    <p>
                      <span className="font-bold">تعذر التوثيق:</span> {handshakeStatus.error}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="font-bold text-xs text-slate-800">
                  التحقق من صلاحية الكتابة الموقّعة (Admin RLS Check)
                </p>
                <p className="text-[11px] text-slate-500">
                  التأكد من صلاحية التعديل في public.system_config باستخدام رمز المشرف الموقّع
                </p>
              </div>
              <button
                type="button"
                onClick={handleInitializeSecretDoc}
                disabled={isInitializingSecretDoc}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 self-start sm:self-auto shadow-sm"
              >
                <KeyRound className={`w-3.5 h-3.5 ${isInitializingSecretDoc ? 'animate-spin' : ''}`} />
                <span>
                  {isInitializingSecretDoc
                    ? 'جاري التحقق...'
                    : 'التحقق من بوابة الأمان (Admin RLS)'}
                </span>
              </button>
            </div>

            {secretDocInitStatus && (
              <div className="p-2.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold border border-slate-200">
                {secretDocInitStatus}
              </div>
            )}
          </div>

          {/* Card 3: Active Supabase Tables, Indexes & Role-Scoped RLS Summary */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    الجداول النشطة وعزل الصلاحيات (Role-Scoped PostgreSQL RLS)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    عزل كامل للبيانات والصور وسجلات العمليات حسب الدور الموثّق في الخادم
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">public.evaluations</span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                    Column + Building RBAC
                  </span>
                </div>
                <span className="text-[11px] text-slate-600">
                  تُحجب أسماء الفاحصين والملاحظات والمحادثات عن الزوار، ويُقيد كل رائد بمبناه فقط
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">public.facility_media</span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                    Authenticated Only
                  </span>
                </div>
                <span className="text-[11px] text-slate-600">
                  محجوب تماماً عن الزوار العامين مع فحص MIME الصارم على الخادم
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">public.audit_logs</span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white font-bold text-[10px]">
                    Admin Read Only
                  </span>
                </div>
                <span className="text-[11px] text-slate-600">
                  سجل رقابي غير قابل للتعديل ومتاح لقراءة المشرف العام فقط
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">private.auth_credentials</span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white font-bold text-[10px]">
                    Locked
                  </span>
                </div>
                <span className="text-[11px] text-slate-600">
                  بصمات التحقق والحماية من التخمين محجوبة كلياً عن واجهات المتصفح
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Architecture & Floors / Towers Editor */}
      {activeTab === 'architecture' && (
        <BuildingStructureEditor
          onCustomizeBuildingFacilities={(bId) => {
            setCustomFacilityBuildingId(bId);
            setActiveTab('facilities');
          }}
        />
      )}

      {/* Campus Map & Google Map Coordinates 3D Editor */}
      {activeTab === 'campus_map' && <CampusMapEditor />}

      {/* Data Management, Export & Per-Building Reset */}
      {activeTab === 'data_management' && (
        <DataManagementTab
          allEvaluations={allEvaluations}
          onRefreshEvaluations={onRefreshEvaluations}
        />
      )}

      {/* Support & Suggestions Hub */}
      {activeTab === 'feedback' && (
        <PlatformFeedbackTab
          tickets={feedbackTickets}
          isLoading={isLoadingFeedback}
          onRefresh={loadFeedbackTickets}
          onTicketUpdated={(updated) =>
            setFeedbackTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
          }
          onTicketDeleted={(deletedId) =>
            setFeedbackTickets((prev) => prev.filter((t) => t.id !== deletedId))
          }
        />
      )}
    </div>
  );
};
