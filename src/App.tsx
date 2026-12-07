// ============================================================================
// تقييم ومتابعة مرافق مباني الإسكان الطلابي — التطبيق الرئيسي (Light Mode)
// ============================================================================

import React, { useState, useEffect } from 'react';
import {
  BuildingInfo,
  FixtureEvaluation,
  BuildingLeaderAuth,
  MaintenanceAuth,
  AdminFeatureFlags,
  SiteMaintenanceConfig,
} from './types/hostel';
import { DEFAULT_BUILDINGS } from './config/buildings';
import { Navbar, AppViewMode } from './components/Common/Navbar';
import { NetworkProgressPopup } from './components/Common/NetworkProgressPopup';
import { MaintenanceGateScreen } from './components/Common/MaintenanceGateScreen';
import { Wrench, Cpu } from 'lucide-react';
import { CampusOverview } from './components/Dashboard/CampusOverview';
import { BuildingDetail } from './components/Dashboard/BuildingDetail';
import { LeadersKPIDashboard } from './components/Dashboard/LeadersKPIDashboard';
import { LeaderPortal } from './components/Inspector/LeaderPortal';
import { MaintenancePortal } from './components/Maintenance/MaintenancePortal';
import { OfficialReportModal } from './components/Reports/OfficialReportModal';
import { PlatformFeedbackModal } from './components/Feedback/PlatformFeedbackModal';
import { AdminGateway } from './components/Admin/AdminGateway';
import { AdminPanel } from './components/Admin/AdminPanel';
import {
  fetchPlatformFeedbackTickets,
  subscribeToPlatformFeedback,
} from './services/feedbackService';
import {
  hydrateVerifiedAuthSession,
} from './utils/sessionStore';
import {
  isAdminUnlocked,
  lockAdminWorkspace,
  getActiveLeaderAuth,
  getActiveMaintenanceAuth,
  exitImpersonation,
  getFeatureFlags,
  saveFeatureFlags,
} from './services/authService';
import {
  fetchAllEvaluations,
  fetchSiteMaintenanceConfig,
  subscribeToBuildingEvaluations,
  subscribeToAllTickets,
  subscribeToGlobalSystemConfig,
  pushLocalSystemConfigsToCloud,
  mergeEvaluationsMonotonically,
} from './services/firestoreService';
import {
  getBuildingStructure,
  syncCampusMapFromIndexedDB,
} from './utils/buildingStructureStore';
import {
  DEFAULT_SITE_MAINTENANCE_CONFIG,
  resolveCurrentUserRole,
  isUserAllowedDuringMaintenance,
  computeMaintenanceRemaining,
} from './utils/maintenanceGate';
import { calculateWingHealth, evaluationHasLeak } from './utils/healthScore';
import { canRoleOpenOfficialReports } from './utils/reportEngine';

function isViewAuthorized(
  view: AppViewMode,
  isAdmin: boolean,
  auth: BuildingLeaderAuth | null,
  maintenanceAuth: MaintenanceAuth | null
): boolean {
  switch (view) {
    case 'campus':
    case 'building_detail':
      return true;
    case 'leaders_kpi':
      return isAdmin || maintenanceAuth?.role === 'viewer';
    case 'leader_portal':
      return isAdmin || !!auth;
    case 'maintenance_portal':
      return isAdmin || (!!maintenanceAuth && maintenanceAuth.role !== 'viewer');
    case 'admin_panel':
      return isAdmin;
    default:
      return false;
  }
}

export function App() {
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [auth, setAuth] = useState<BuildingLeaderAuth | null>(null);
  const [maintenanceAuth, setMaintenanceAuth] = useState<MaintenanceAuth | null>(null);
  const [featureFlags, setFeatureFlags] = useState<AdminFeatureFlags>(getFeatureFlags());
  const [activeView, setActiveView] = useState<AppViewMode>('campus');
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const evalBld = params.get('evaluate')?.toUpperCase();
      if (evalBld && /^B\d{2}$/.test(evalBld)) return evalBld;

      const saved = localStorage.getItem('hostels_selected_building_id');
      if (saved && /^B\d{2}$/.test(saved)) return saved;
    } catch {}
    return 'B14';
  });

  const [auditTarget, setAuditTarget] = useState<{ wingId?: number; floor?: number }>({});

  const [buildings, setBuildings] = useState<BuildingInfo[]>(DEFAULT_BUILDINGS);
  const [allEvaluations, setAllEvaluations] = useState<FixtureEvaluation[]>([]);
  const [showReportModal, setShowReportModal] = useState<boolean>(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState<boolean>(false);
  const [feedbackUnreadCount, setFeedbackUnreadCount] = useState<number>(0);
  const [showLoginModal, setShowLoginModal] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return !!params.get('evaluate') && !isAdminUnlocked() && !getActiveLeaderAuth();
    } catch {
      return false;
    }
  });
  const [loginInitialMode, setLoginInitialMode] = useState<'leader' | 'maintenance' | 'admin'>(
    'leader'
  );
  const [siteMaintenance, setSiteMaintenance] = useState<SiteMaintenanceConfig>(
    DEFAULT_SITE_MAINTENANCE_CONFIG
  );
  const [maintenanceChecked, setMaintenanceChecked] = useState<boolean>(false);
  const [isRefreshingMaintenance, setIsRefreshingMaintenance] = useState<boolean>(false);

  const currentUserRole = resolveCurrentUserRole(isAdmin, auth, maintenanceAuth);
  const isAllowedByMaintenance = isUserAllowedDuringMaintenance(
    siteMaintenance,
    currentUserRole
  );
  const canBootApp = maintenanceChecked && isAllowedByMaintenance;

  const refreshMaintenanceGate = async () => {
    setIsRefreshingMaintenance(true);
    try {
      const cfg = await fetchSiteMaintenanceConfig();
      setSiteMaintenance(cfg);
    } finally {
      setMaintenanceChecked(true);
      setIsRefreshingMaintenance(false);
    }
  };

  const handleNavigate = (view: AppViewMode, forceAuthorized = false) => {
    if (!forceAuthorized && !isViewAuthorized(view, isAdmin, auth, maintenanceAuth)) {
      const fallbackView: AppViewMode =
        maintenanceAuth?.role === 'viewer' ? 'leaders_kpi' : 'campus';
      setActiveView(fallbackView);
      try {
        localStorage.setItem('hostels_active_view', fallbackView);
      } catch {}
      return;
    }
    setActiveView(view);
    try {
      localStorage.setItem('hostels_active_view', view);
    } catch {}
  };

  const handleSelectBuilding = (bId: string) => {
    setSelectedBuildingId(bId);
    try {
      localStorage.setItem('hostels_selected_building_id', bId);
    } catch {}
  };

  // Earliest Boot Verification: Server JWT Session + Single-Request Maintenance Gate
  useEffect(() => {
    let active = true;

    Promise.all([hydrateVerifiedAuthSession(), fetchSiteMaintenanceConfig()]).then(
      ([, cfg]) => {
        if (!active) return;
        const adminNow = isAdminUnlocked();
        const leaderNow = getActiveLeaderAuth();
        const maintNow = getActiveMaintenanceAuth();

        setIsAdmin(adminNow);
        setAuth(leaderNow);
        setMaintenanceAuth(maintNow);

        if (leaderNow?.buildingId && !adminNow) {
          setSelectedBuildingId(leaderNow.buildingId);
        }

        let initialView: AppViewMode = 'campus';
        try {
          const params = new URLSearchParams(window.location.search);
          const saved = localStorage.getItem('hostels_active_view') as AppViewMode | null;
          if (params.get('evaluate') && (adminNow || leaderNow)) {
            initialView = 'leader_portal';
          } else if (
            saved &&
            [
              'campus',
              'leaders_kpi',
              'building_detail',
              'leader_portal',
              'maintenance_portal',
              'admin_panel',
            ].includes(saved) &&
            isViewAuthorized(saved, adminNow, leaderNow, maintNow)
          ) {
            initialView = saved;
          } else if (maintNow) {
            initialView = maintNow.role === 'viewer' ? 'leaders_kpi' : 'maintenance_portal';
          } else if (leaderNow) {
            initialView = 'leader_portal';
          } else if (adminNow) {
            initialView = 'admin_panel';
          }
        } catch {}

        setActiveView(initialView);
        setSiteMaintenance(cfg);
        setMaintenanceChecked(true);
      }
    );

    const handleMaintenanceUpdated = (e: any) => {
      if (e?.detail && typeof e.detail === 'object') {
        setSiteMaintenance(e.detail as SiteMaintenanceConfig);
      }
    };
    window.addEventListener('hostels_site_maintenance_updated', handleMaintenanceUpdated);
    return () => {
      active = false;
      window.removeEventListener('hostels_site_maintenance_updated', handleMaintenanceUpdated);
    };
  }, []);

  // Main App Bootstrap — Strictly Gated on canBootApp
  useEffect(() => {
    if (!canBootApp) return;

    syncCampusMapFromIndexedDB();
    loadAllEvaluations();
    const unsubGlobalConfig = subscribeToGlobalSystemConfig();

    const handleResetEvent = (e: any) => {
      const bId = e?.detail?.buildingId;
      if (bId) {
        setAllEvaluations((prev) => {
          const filtered = prev.filter(
            (item) => item?.buildingId && item.buildingId.toUpperCase() !== bId.toUpperCase()
          );
          updateBuildingsStats(filtered);
          return filtered;
        });
      }
      loadAllEvaluations();
    };

    const handleFlagsUpdated = (e: any) => {
      if (e?.detail && typeof e.detail === 'object') {
        setFeatureFlags((prev) => ({ ...prev, ...e.detail }));
      } else {
        setFeatureFlags(getFeatureFlags());
      }
    };

    const handleStructureUpdated = () => {
      setBuildings((prev) =>
        prev.map((b) => {
          const struct = getBuildingStructure(b.id);
          const uniqueWings = new Set<number>();
          for (let f = 1; f <= (struct.floorsCount || 5); f++) {
            for (const w of struct.floorTowers[f] || [1, 2, 3, 4]) {
              uniqueWings.add(w);
            }
          }
          return {
            ...b,
            floorsCount: struct.floorsCount || b.floorsCount || 5,
            wingsCount: uniqueWings.size || 4,
            structure: struct,
          };
        })
      );
    };

    handleStructureUpdated();
    window.addEventListener('hostels_building_reset', handleResetEvent);
    window.addEventListener('hostels_feature_flags_updated', handleFlagsUpdated);
    window.addEventListener('hostels_structure_updated', handleStructureUpdated);
    return () => {
      unsubGlobalConfig();
      window.removeEventListener('hostels_building_reset', handleResetEvent);
      window.removeEventListener('hostels_feature_flags_updated', handleFlagsUpdated);
      window.removeEventListener('hostels_structure_updated', handleStructureUpdated);
    };
  }, [canBootApp]);

  const loadAllEvaluations = async () => {
    const evals = await fetchAllEvaluations();
    const cleanEvals = evals.filter((e) => !e.isDeleted);
    setAllEvaluations((prev) => {
      const merged = mergeEvaluationsMonotonically(prev, cleanEvals);
      updateBuildingsStats(merged);
      return merged;
    });
  };

  // Enforce activeView validity synchronously so unauthorized screens can NEVER render
  const effectiveView: AppViewMode = isViewAuthorized(
    activeView,
    isAdmin,
    auth,
    maintenanceAuth
  )
    ? activeView
    : maintenanceAuth?.role === 'viewer'
    ? 'leaders_kpi'
    : 'campus';

  const leaderPortalBuildingId =
    !isAdmin && auth ? auth.buildingId : selectedBuildingId;
  const activeSubscriptionBuildingId =
    effectiveView === 'leader_portal' ? leaderPortalBuildingId : selectedBuildingId;

  useEffect(() => {
    if (!canBootApp || !activeSubscriptionBuildingId) return;
    const unsubscribe = subscribeToBuildingEvaluations(
      activeSubscriptionBuildingId,
      (buildingEvals) => {
        setAllEvaluations((prev) => {
          const others = prev.filter(
            (e) =>
              e?.buildingId &&
              e.buildingId !== activeSubscriptionBuildingId &&
              !e.isDeleted
          );
          const existingForBuilding = prev.filter(
            (e) => e?.buildingId === activeSubscriptionBuildingId && !e.isDeleted
          );
          const mergedBuilding = mergeEvaluationsMonotonically(
            existingForBuilding,
            buildingEvals.filter((e) => !e.isDeleted)
          );
          const combined = [...others, ...mergedBuilding];
          updateBuildingsStats(combined);
          return combined;
        });
      }
    );

    return () => unsubscribe();
  }, [canBootApp, activeSubscriptionBuildingId]);

  // Real-time campus-wide ticket listener so leader confirmations & maintenance updates sync immediately
  useEffect(() => {
    const shouldListenToAllTickets =
      effectiveView === 'maintenance_portal' ||
      effectiveView === 'leader_portal' ||
      isAdmin ||
      !!maintenanceAuth;
    if (!canBootApp || !shouldListenToAllTickets) return;

    const unsubscribe = subscribeToAllTickets((liveTickets) => {
      setAllEvaluations((prev) => {
        const merged = mergeEvaluationsMonotonically(prev, liveTickets);
        updateBuildingsStats(merged);
        return merged;
      });
    });

    return () => unsubscribe();
  }, [canBootApp, effectiveView, isAdmin, maintenanceAuth]);

  // Real-time feedback unread reply badge counter for authenticated staff
  useEffect(() => {
    const isStaffUser = !isAdmin && (!!auth || !!maintenanceAuth);
    if (!canBootApp || !isStaffUser) {
      setFeedbackUnreadCount(0);
      return;
    }

    let cancelled = false;
    const refreshUnread = () => {
      fetchPlatformFeedbackTickets()
        .then((list) => {
          if (!cancelled) {
            setFeedbackUnreadCount(list.filter((t) => t.hasUnreadAdminReply).length);
          }
        })
        .catch(() => {});
    };

    refreshUnread();
    const unsub = subscribeToPlatformFeedback(refreshUnread);
    return () => {
      cancelled = true;
      unsub();
    };
  }, [canBootApp, isAdmin, auth, maintenanceAuth]);

  const updateBuildingsStats = (evals: FixtureEvaluation[]) => {
    setBuildings((prev) =>
      prev.map((b) => {
        const struct = getBuildingStructure(b.id);
        const uniqueWings = new Set<number>();
        for (let f = 1; f <= (struct.floorsCount || 5); f++) {
          for (const w of struct.floorTowers[f] || [1, 2, 3, 4]) {
            uniqueWings.add(w);
          }
        }
        const bEvals = evals.filter((e) => e?.buildingId === b.id && !e.isDeleted);
        const health = calculateWingHealth(bEvals);
        const leaks = bEvals.filter((e) => e.status !== 'operational' && evaluationHasLeak(e)).length;
        const criticals = bEvals.filter((e) => e.status === 'broken').length;
        const warnings = bEvals.filter((e) => e.status === 'needs_maintenance').length;

        return {
          ...b,
          floorsCount: struct.floorsCount || b.floorsCount || 5,
          wingsCount: uniqueWings.size || 4,
          structure: struct,
          healthScore: health,
          status:
            health === null
              ? 'uninspected'
              : health >= 80
              ? 'good'
              : health >= 50
              ? 'warning'
              : 'critical',
          stats: {
            totalEvaluations: bEvals.length,
            criticalIssues: criticals,
            warningIssues: warnings,
            waterLeaks: leaks,
            activeDefectsCount: criticals + warnings,
          },
        };
      })
    );
  };

  const handleAdminUnlocked = () => {
    setIsAdmin(true);
    setAuth(null);
    setMaintenanceAuth(null);
    setShowLoginModal(false);
    handleNavigate('admin_panel', true);
    if (canBootApp) {
      pushLocalSystemConfigsToCloud().catch(() => {});
      loadAllEvaluations();
    }
  };

  const handleLeaderLogin = (leaderAuth: BuildingLeaderAuth) => {
    setIsAdmin(false);
    setAuth(leaderAuth);
    setMaintenanceAuth(null);
    setShowLoginModal(false);
    handleSelectBuilding(leaderAuth.buildingId);
    handleNavigate('leader_portal', true);
    if (maintenanceChecked && isUserAllowedDuringMaintenance(siteMaintenance, 'building_leader')) {
      if (canBootApp) {
        pushLocalSystemConfigsToCloud().catch(() => {});
        loadAllEvaluations();
      }
    }
  };

  const handleMaintenanceLogin = (mAuth: MaintenanceAuth) => {
    setIsAdmin(false);
    setAuth(null);
    setMaintenanceAuth(mAuth);
    setShowLoginModal(false);
    handleNavigate(mAuth.role === 'viewer' ? 'leaders_kpi' : 'maintenance_portal', true);
    const nextRole =
      mAuth.role === 'cleaning'
        ? 'cleaning'
        : mAuth.role === 'viewer'
        ? 'viewer'
        : 'maintenance';
    if (canBootApp && isUserAllowedDuringMaintenance(siteMaintenance, nextRole)) {
      loadAllEvaluations();
    }
  };

  const handleImpersonate = (impersonatedAuth: BuildingLeaderAuth) => {
    setAuth(impersonatedAuth);
    setMaintenanceAuth(null);
    handleSelectBuilding(impersonatedAuth.buildingId);
    handleNavigate('leader_portal', true);
  };

  const handleExitImpersonation = () => {
    exitImpersonation();
    setAuth(null);
    handleNavigate('admin_panel', true);
  };

  const handleLockSession = () => {
    lockAdminWorkspace();
    setIsAdmin(false);
    setAuth(null);
    setMaintenanceAuth(null);
    setShowReportModal(false);
    setShowFeedbackModal(false);
    setFeedbackUnreadCount(0);
    handleNavigate('campus', true);
  };

  const handleUpdateFeatureFlags = (newFlags: AdminFeatureFlags) => {
    setFeatureFlags(newFlags);
    saveFeatureFlags(newFlags);
  };

  const handleOpenLogin = (mode: 'leader' | 'maintenance' | 'admin' = 'leader') => {
    setLoginInitialMode(mode);
    setShowLoginModal(true);
  };

  if (!maintenanceChecked) {
    return (
      <div
        className="min-h-screen bg-slate-100 text-slate-800 flex flex-col items-center justify-center p-6 font-sans"
        dir="rtl"
      >
        <div className="bg-white border border-slate-200 rounded-2xl px-6 py-5 shadow-xs flex items-center gap-3">
          <div className="w-5 h-5 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-bold text-slate-800">جاري التحقق من حالة النظام...</span>
        </div>
      </div>
    );
  }

  if (!isAllowedByMaintenance) {
    return (
      <>
        <MaintenanceGateScreen
          config={siteMaintenance}
          currentRole={currentUserRole}
          isRefreshing={isRefreshingMaintenance}
          onRefreshStatus={refreshMaintenanceGate}
          onOpenLogin={() => handleOpenLogin('admin')}
          onLogout={currentUserRole !== 'public' ? handleLockSession : undefined}
        />
        {showLoginModal && (
          <AdminGateway
            onAdminUnlocked={handleAdminUnlocked}
            onLeaderLogin={handleLeaderLogin}
            onMaintenanceLogin={handleMaintenanceLogin}
            initialMode={loginInitialMode}
            initialBuildingId={selectedBuildingId}
            onClose={() => setShowLoginModal(false)}
          />
        )}
      </>
    );
  }

  const isLocked = !isAdmin && !auth && !maintenanceAuth && !featureFlags.enablePublicView;

  if (isLocked) {
    return (
      <AdminGateway
        onAdminUnlocked={handleAdminUnlocked}
        onLeaderLogin={handleLeaderLogin}
        onMaintenanceLogin={handleMaintenanceLogin}
        initialMode={loginInitialMode}
        initialBuildingId={selectedBuildingId}
      />
    );
  }

  const currentBuilding = buildings.find((b) => b.id === selectedBuildingId) || buildings[0];
  const currentBuildingEvals = allEvaluations.filter((e) => e.buildingId === selectedBuildingId);

  const isViewerRole = maintenanceAuth?.role === 'viewer' && !isAdmin;
  const isOwnLeaderBuilding =
    !!auth && auth.buildingId.toUpperCase() === currentBuilding.id.toUpperCase();
  const canEditCurrentBuilding = isAdmin || isOwnLeaderBuilding;
  const canViewSensitiveDetails = isAdmin || isViewerRole || isOwnLeaderBuilding;
  const canOpenOfficialReport = canRoleOpenOfficialReports(featureFlags, currentUserRole);

  const pendingEvalCount =
    isAdmin || auth
      ? allEvaluations.filter(
          (e) =>
            !e.isDeleted &&
            e.buildingId === (auth?.buildingId || selectedBuildingId) &&
            e.maintenanceTicket?.status === 'pending_evaluation'
        ).length
      : 0;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans">
      <Navbar
        activeView={effectiveView}
        isAdmin={isAdmin}
        auth={auth}
        maintenanceAuth={maintenanceAuth}
        featureFlags={featureFlags}
        pendingEvaluationCount={pendingEvalCount}
        feedbackUnreadCount={feedbackUnreadCount}
        onNavigate={handleNavigate}
        onOpenReportModal={() => {
          if (canOpenOfficialReport) setShowReportModal(true);
        }}
        onOpenFeedbackModal={() => setShowFeedbackModal(true)}
        onOpenLogin={handleOpenLogin}
        onExitImpersonation={handleExitImpersonation}
        onLockSession={handleLockSession}
      />

      {siteMaintenance.enabled && (
        <div
          className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-2 text-xs font-medium"
          dir="rtl"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="font-bold">وضع الصيانة مفعّل حالياً (الموقع مغلق عن غير المصرح لهم)</span>
              {(() => {
                const rem = computeMaintenanceRemaining(siteMaintenance.expectedEndDate);
                if (!rem.hasTarget) return null;
                return (
                  <span className="text-amber-800">
                    • {rem.summaryAr} (<span className="font-mono" dir="ltr">{rem.formattedDate}</span>)
                  </span>
                );
              })()}
            </div>
            {isAdmin && effectiveView !== 'admin_panel' && (
              <button
                type="button"
                onClick={() => handleNavigate('admin_panel', true)}
                className="px-2.5 py-1 rounded-lg bg-amber-900 hover:bg-amber-800 text-white text-[11px] font-bold transition"
              >
                إعدادات وضع الصيانة
              </button>
            )}
          </div>
        </div>
      )}

      <main className="flex-1 p-3 pb-24 sm:p-6 sm:pb-24 md:p-8 md:pb-8">
        {effectiveView === 'campus' && (
          <CampusOverview
            buildings={buildings}
            allEvaluations={allEvaluations}
            onSelectBuilding={(bId) => {
              handleSelectBuilding(bId);
              handleNavigate('building_detail');
            }}
            onOpenReportModal={() => {
              if (canOpenOfficialReport) setShowReportModal(true);
            }}
            onOpenLogin={() => handleOpenLogin('leader')}
            isAuthenticated={isAdmin || !!auth || !!maintenanceAuth}
            canOpenReport={canOpenOfficialReport}
          />
        )}

        {effectiveView === 'leaders_kpi' && (isAdmin || isViewerRole) && (
          <LeadersKPIDashboard
            buildings={buildings}
            allEvaluations={allEvaluations}
            isReadOnlyViewer={isViewerRole}
            viewerName={maintenanceAuth?.technicianName}
            onSelectBuilding={(bId) => {
              handleSelectBuilding(bId);
              handleNavigate('building_detail');
            }}
          />
        )}

        {effectiveView === 'building_detail' && (
          <BuildingDetail
            building={currentBuilding}
            evaluations={currentBuildingEvals}
            onBack={() => handleNavigate('campus')}
            onOpenAudit={(wingId, floor) => {
              if (canEditCurrentBuilding) {
                setAuditTarget({ wingId, floor });
                handleNavigate('leader_portal');
              } else if (!isViewerRole) {
                handleOpenLogin('leader');
              }
            }}
            onOpenReport={() => {
              if (canOpenOfficialReport) setShowReportModal(true);
            }}
            isAuthenticated={canEditCurrentBuilding}
            canViewSensitiveDetails={canViewSensitiveDetails}
            canOpenReport={
              canOpenOfficialReport &&
              (isAdmin || isViewerRole || !!maintenanceAuth || isOwnLeaderBuilding)
            }
            canResolveTimeline={canEditCurrentBuilding}
            isViewerOnly={isViewerRole}
            currentUserName={
              auth?.leaderName ||
              (isAdmin ? 'المشرف العام' : maintenanceAuth?.technicianName || 'فريق المتابعة الميدانية')
            }
            onOpenLogin={!isViewerRole ? () => handleOpenLogin('leader') : undefined}
          />
        )}

        {effectiveView === 'leader_portal' && (isAdmin || !!auth) && (
          <LeaderPortal
            buildings={buildings}
            activeBuildingId={leaderPortalBuildingId}
            evaluations={allEvaluations}
            inspectorName={auth?.leaderName || 'المشرف العام'}
            isAdmin={isAdmin}
            initialWingId={auditTarget.wingId}
            initialFloor={auditTarget.floor}
            onChangeBuilding={(bId) => {
              if (isAdmin) handleSelectBuilding(bId);
            }}
            onRefreshEvaluations={loadAllEvaluations}
            isReadOnly={false}
            onOpenLogin={() => handleOpenLogin('leader')}
          />
        )}

        {effectiveView === 'maintenance_portal' &&
          (isAdmin || (!!maintenanceAuth && maintenanceAuth.role !== 'viewer')) && (
            <MaintenancePortal
              buildings={buildings}
              allEvaluations={allEvaluations}
              technicianName={
                maintenanceAuth?.technicianName ||
                (isAdmin ? 'المشرف العام (إدارة الصيانة والخدمات)' : 'فريق الصيانة')
              }
              portalRole={maintenanceAuth?.role === 'cleaning' ? 'cleaning' : 'maintenance'}
              isAdmin={isAdmin}
              onRefreshEvaluations={loadAllEvaluations}
            />
          )}

        {effectiveView === 'admin_panel' && isAdmin && (
          <AdminPanel
            featureFlags={featureFlags}
            onUpdateFeatureFlags={handleUpdateFeatureFlags}
            onImpersonateLeader={handleImpersonate}
            onBackToDashboard={() => handleNavigate('campus')}
            allEvaluations={allEvaluations}
            onRefreshEvaluations={loadAllEvaluations}
          />
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 px-4 py-3.5 mb-16 md:mb-0 print:hidden">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-2 text-slate-700 font-bold">
            <Cpu className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>تطوير وتشغيل: لجنة الابتكار والتطوير التقني</span>
          </div>
          <span className="text-slate-500">
            مبادرة طلابية لخدمة ومتابعة مرافق الإسكان الطلابي
          </span>
        </div>
      </footer>

      {showReportModal && canOpenOfficialReport && (
        <OfficialReportModal
          buildings={buildings}
          allEvaluations={allEvaluations}
          scopedBuildingId={!isAdmin && auth ? auth.buildingId : undefined}
          onClose={() => setShowReportModal(false)}
        />
      )}

      {showFeedbackModal && !isAdmin && (!!auth || !!maintenanceAuth) && (
        <PlatformFeedbackModal
          submittedByRole={
            auth
              ? 'leader'
              : maintenanceAuth?.role === 'cleaning'
              ? 'cleaning'
              : maintenanceAuth?.role === 'viewer'
              ? 'viewer'
              : 'maintenance'
          }
          submittedByName={
            auth?.leaderName || maintenanceAuth?.technicianName || 'مستخدم المنصة'
          }
          buildingId={auth?.buildingId || (effectiveView === 'building_detail' ? selectedBuildingId : undefined)}
          activeView={effectiveView}
          onUnreadCountChange={setFeedbackUnreadCount}
          onClose={() => setShowFeedbackModal(false)}
        />
      )}

      {showLoginModal && (
        <AdminGateway
          onAdminUnlocked={handleAdminUnlocked}
          onLeaderLogin={handleLeaderLogin}
          onMaintenanceLogin={handleMaintenanceLogin}
          initialMode={loginInitialMode}
          initialBuildingId={selectedBuildingId}
          onClose={() => setShowLoginModal(false)}
        />
      )}

      {/* Animated Download/Upload Network Progress Bar Popup */}
      <NetworkProgressPopup />
    </div>
  );
}

export default App;
