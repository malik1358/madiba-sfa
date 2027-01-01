import "./globals.css";
import { ACTIVE_PALETTE, paletteById } from "./lib/themePalettes";
import ThemePaletteBoot from "./components/ThemePaletteBoot";
import BuildUpdateWatcher from "./components/BuildUpdateWatcher";
import GlobalAppStatus from "./components/GlobalAppStatus";
import OfflineSyncBadge from "./components/OfflineSyncBadge";
import WorkdayTimesBar from "./components/WorkdayTimesBar";
import GlobalLogoutButton from "./components/GlobalLogoutButton";
import AdminLoginAsControl from "./components/AdminLoginAsControl";
import AppBackButton from "./components/AppBackButton";
import AppMainNav from "./components/AppMainNav";
import ReportTableSorter from "./components/ReportTableSorter";
import NativeFieldTracking from "./components/NativeFieldTracking";
import AndroidApkUpdateBanner from "./components/AndroidApkUpdateBanner";
import AppOnlyAccessGate from "./components/AppOnlyAccessGate";
import PwaShell from "./components/PwaShell";
import { AppLanguageProvider } from "./lib/appLanguage";
import { AppPopupProvider } from "./components/AppPopupProvider";
import MorningAttendanceRedirect from "./components/MorningAttendanceRedirect";
import CollectorLoginNearCustomerPrompt from "./components/CollectorLoginNearCustomerPrompt";
import MorningStaleCustomersPrompt from "./components/MorningStaleCustomersPrompt";
import { resolveBuildId, resolveBuildTime, formatBuildDateTime } from "./lib/buildInfo";
import { isNonProductionAppEnv, resolveAppEnvironmentLabel } from "./lib/appEnvironment";

export const metadata = {
  title: "MADIBA SFA",
  description: "KSA Sales Force Automation System",
  other: {
    google: "notranslate",
  },
  manifest: "/manifest.webmanifest",
  applicationName: "MADIBA SFA",
  appleWebApp: {
    capable: true,
    title: "MADIBA SFA",
    statusBarStyle: "default",
  },
  themeColor: paletteById(ACTIVE_PALETTE).colors.shell,
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: paletteById(ACTIVE_PALETTE).colors.shell,
};

export default function RootLayout({ children }) {
  const isLocal = isNonProductionAppEnv();
  const environment = resolveAppEnvironmentLabel();
  const buildId = resolveBuildId();
  const buildTime = formatBuildDateTime(resolveBuildTime());

  return (
    <html lang="en" translate="no" className="notranslate" data-palette={ACTIVE_PALETTE} data-theme="light">
      <body data-build-id={buildId} data-build-time={buildTime}>
        <AppLanguageProvider>
          <AppPopupProvider>
            <ThemePaletteBoot />
            {isLocal && (
              <div className="environmentBanner" role="status">
                LOCAL / DEV - TEST DATA ONLY
              </div>
            )}
            <BuildUpdateWatcher />
            <PwaShell />
            <NativeFieldTracking />
            <AndroidApkUpdateBanner />
            <AppOnlyAccessGate />
            <MorningAttendanceRedirect />
            <CollectorLoginNearCustomerPrompt />
            <MorningStaleCustomersPrompt />
            <GlobalAppStatus environment={environment} buildId={buildId} buildTime={buildTime} />
            <OfflineSyncBadge />
            <WorkdayTimesBar />
            <AppMainNav />
            <ReportTableSorter />
            <AppBackButton />
            <AdminLoginAsControl />
            <GlobalLogoutButton />
            {children}
          </AppPopupProvider>
        </AppLanguageProvider>
      </body>
    </html>
  );
}
