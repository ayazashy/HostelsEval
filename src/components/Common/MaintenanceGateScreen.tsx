// ============================================================================
// صفحة وضع الصيانة — حاجز مبكر قبل تحميل بيانات الموقع
// Light Mode UI • Lucide Icons • English Standardized Dates YYYY/MM/DD
// ============================================================================

import React from 'react';
import {
  Wrench,
  Calendar,
  Clock,
  ShieldCheck,
  RefreshCw,
  LogOut,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { SiteMaintenanceConfig, SiteUserRole } from '../../types/hostel';
import { computeMaintenanceRemaining } from '../../utils/maintenanceGate';

interface MaintenanceGateScreenProps {
  config: SiteMaintenanceConfig;
  currentRole: SiteUserRole;
  isRefreshing: boolean;
  onRefreshStatus: () => void;
  onOpenLogin: () => void;
  onLogout?: () => void;
}

const ROLE_LABELS_AR: Record<SiteUserRole, string> = {
  admin: 'المشرف العام',
  building_leader: 'رائد المبنى',
  maintenance: 'فريق الصيانة',
  cleaning: 'فريق النظافة والخدمات',
  viewer: 'مستعرض المؤشرات',
  public: 'زائر عام',
};

export const MaintenanceGateScreen: React.FC<MaintenanceGateScreenProps> = ({
  config,
  currentRole,
  isRefreshing,
  onRefreshStatus,
  onOpenLogin,
  onLogout,
}) => {
  const remaining = computeMaintenanceRemaining(config.expectedEndDate);

  return (
    <div
      className="min-h-screen bg-slate-100 text-slate-900 flex flex-col items-center justify-center p-4 sm:p-6 font-sans"
      dir="rtl"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-3xl shadow-sm p-6 sm:p-8 flex flex-col gap-6">
        {/* Header Icon & Title */}
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shadow-xs">
            <Wrench className="w-8 h-8" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            الموقع تحت الصيانة والتحديث
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed max-w-md">
            نعمل حالياً على تحديث ومزامنة البيانات السحابية لضمان سلامة السجلات.
          </p>
        </div>

        {/* Expected Completion Date & Remaining Days/Hours */}
        {remaining.hasTarget && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{remaining.summaryAr}</span>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-xs font-mono font-bold text-slate-800 dir-ltr">
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                <span dir="ltr">{remaining.formattedDate}</span>
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-amber-800 border-t border-amber-200/70 pt-2.5">
              <span>تاريخ الانتهاء المتوقع</span>
              <span className="font-mono font-bold" dir="ltr">
                {remaining.formattedDate}
              </span>
            </div>
          </div>
        )}

        {/* Custom Admin Message */}
        {config.messageAr && config.messageAr.trim().length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs sm:text-sm text-slate-700 leading-relaxed flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{config.messageAr}</span>
          </div>
        )}

        {/* Authenticated non-whitelisted user notice */}
        {currentRole !== 'public' && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                الوصول لحساب <strong>{ROLE_LABELS_AR[currentRole]}</strong> متوقف مؤقتاً أثناء فترة الصيانة.
              </span>
            </div>
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold text-[11px] flex items-center gap-1 shrink-0 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>تسجيل الخروج</span>
              </button>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onRefreshStatus}
            disabled={isRefreshing}
            className="flex-1 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'جاري التحقق...' : 'تحديث الحالة'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenLogin}
            className="flex-1 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-slate-700" />
            <span>دخول المصرح لهم / المشرف</span>
          </button>
        </div>

        <div className="text-center text-[11px] text-slate-400 pt-1">
          تطوير وتشغيل: <span className="font-bold text-slate-600">لجنة الابتكار والتطوير التقني</span>
        </div>
      </div>
    </div>
  );
};
