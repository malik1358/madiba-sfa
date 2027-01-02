"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "./lib/supabase";
import { withTimeout } from "./lib/authSession";
import { loginErrorMessage } from "./lib/loginError";
import { useAppLanguage } from "./lib/appLanguage";
import MorningAttendanceGate from "./components/MorningAttendanceGate";
import DashboardNearestCustomers from "./components/DashboardNearestCustomers";
import SupabaseUnavailable from "./components/SupabaseUnavailable";
import { listAccessibleModules, shouldRequireTransactionGps } from "./lib/moduleAccess";
import { hasMorningAttendanceToday, isMorningAttendanceRequiredForRole } from "./lib/morningAttendance";
import { useAppPopup } from "./components/AppPopupProvider";
import { isAndroidBatteryRestricted } from "./lib/androidBatteryOptimization";
import { probeGpsLocationWithRetries } from "./lib/geo";
import { isAtHomeDeskLocation, writeDeskModeState, clearDeskModeState, readDeskModeState, isDeskModeCacheFresh, isDeskModeSignInGraceActive } from "./lib/deskMode";
import { evaluateNativeAndroidApkVersion } from "./lib/androidAppVersion";
import AndroidApkUpdateRequired from "./components/AndroidApkUpdateRequired";
import { useLogoutWithDaySummary } from "./hooks/useLogoutWithDaySummary";
import { postSinglePlatformSession } from "./lib/authSessionLimit";
import { isNativeAndroidPlatform } from "./lib/nativeFieldTracking";
import { useModuleAccess } from "./hooks/useModuleAccess";
import { clearCatalogueReturn, readCatalogueReturn } from "./lib/productCatalogue";

const PROFILE_LOAD_TIMEOUT_MS = 15000;

export default function Home() {
  const { language, ar, dir, setLanguage } = useAppLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);

  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [checkingApkVersion, setCheckingApkVersion] = useState(true);
  const [apkVersionState, setApkVersionState] = useState(null);

  const router = useRouter();
  const { showPopup } = useAppPopup();
  const { requestLogout, dialog: logoutDialog, busy: logoutBusy } = useLogoutWithDaySummary();
  const { access: moduleAccess } = useModuleAccess();
  const isCollectionOnlyAccess = moduleAccess.collectionOnly;
  const hasManagementAccess = moduleAccess.hasManagementPanel;

  const dashboardModules = listAccessibleModules(moduleAccess, [
    "myDay",
    "customerAudit",
    "visitWithoutOrder",
    "productCatalogue",
    "pendingOrders",
    "newCustomer",
    "myPerformance",
    "mySalesInvoices",
    "myCollections",
    "paymentCollections",
    "stockTake",
    "training",
  ]).map((module) => ({
    ...module,
    icon: {
      myDay: "📍",
      customerAudit: "👥",
      newOrder: "🛒",
      visitWithoutOrder: "📝",
      productCatalogue: "📖",
      pendingOrders: "⏳",
      newCustomer: "➕",
      myPerformance: "🎯",
      mySalesInvoices: "🧾",
      myCollections: "💰",
      paymentCollections: "💰",
      stockTake: "📦",
      training: "🎬",
    }[module.moduleKey] || "•",
    title: {
      myDay: ar ? "يومي" : "My Day",
      customerAudit: ar ? "عملائي" : "My Customers",
      newOrder: ar ? "طلب جديد" : "New Order",
      visitWithoutOrder: ar ? "زيارة بدون طلب" : "Visit Without Order",
      productCatalogue: ar ? "كتالوج المنتجات" : "Product Catalogue",
      pendingOrders: ar ? "طلبات معلقة قديمة" : "Old Pending Orders",
      newCustomer: ar ? "عميل جديد" : "New Customer",
      myPerformance: ar ? "أدائي" : "My Performance",
      mySalesInvoices: ar ? "فواتير المبيعات" : "My Sales Invoices",
      myCollections: ar ? "التحصيلات" : "My Collections",
      paymentCollections: ar ? "التحصيلات" : "Collections",
      stockTake: ar ? "جرد المخزون" : "Stock Take",
      training: ar ? "فيديوهات التدريب" : "Training Videos",
    }[module.moduleKey] || module.label,
    subtitle: {
      myDay: ar ? "زيارات ومتابعات اليوم" : "Today's visits & follow-ups",
      customerAudit: ar ? "بحث وسجل العملاء" : "Search & customer history",
      newOrder: ar ? "إنشاء طلب للعميل" : "Create customer order",
      visitWithoutOrder: ar ? "تسجيل زيارة بدون إنشاء طلب" : "Record a visit without an order",
      productCatalogue: ar ? "صور المنتجات والأسعار وإنشاء طلب" : "Product photos, prices, and customer orders",
      pendingOrders: ar ? "عرض الطلبات غير المكتملة" : "View unfinished draft orders",
      newCustomer: ar ? "تسجيل عميل محتمل" : "Register a new prospect",
      myPerformance: ar ? "الأهداف والنتائج" : "KRA & KPI progress",
      mySalesInvoices: ar ? "فواتير المبيعات والأصناف" : "Invoices, customers, and items",
      myCollections: ar ? "متابعة التحصيل والزيارات" : "Collection queue and visit tracking",
      paymentCollections: ar ? "متابعة التحصيل والزيارات" : "Collection queue and visit tracking",
      stockTake: ar ? "مسح باركود وإدخال الكمية" : "Scan barcode and enter quantity",
      training: ar ? "شاهد طريقة استخدام التطبيق" : "Watch how to use the app",
    }[module.moduleKey] || "",
  }));

  useEffect(() => {
    const supabase = getSupabaseClient();

    if (!supabase) {
      setLoading(false);
      return;
    }

    checkSession(supabase);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // checkSession already loads the restored session. Ignore INITIAL_SESSION and
      // token refreshes so Home does not stampede /rest/v1/profiles on every mount.
      if (event === "SIGNED_IN" && session?.user) {
        setUser(session.user);
        loadProfile(session.user.id);
        return;
      }
      if (event === "SIGNED_OUT") {
        setUser((current) => {
          if (current?.id) clearDeskModeState(current.id);
          return null;
        });
        setProfile(null);
        setProfileError("");
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function verifyApkVersionForLogin() {
      setCheckingApkVersion(true);
      try {
        const result = await evaluateNativeAndroidApkVersion();
        if (!cancelled) setApkVersionState(result);
      } finally {
        if (!cancelled) setCheckingApkVersion(false);
      }
    }

    verifyApkVersionForLogin();

    return () => {
      cancelled = true;
    };
  }, []);

  async function checkSession(supabaseClient = getSupabaseClient()) {
    if (!supabaseClient) {
      setLoading(false);
      return;
    }

    try {
      const sessionResult = await Promise.race([
        supabaseClient.auth.getSession(),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error("Session check timed out")), 10000);
        }),
      ]);

      const session = sessionResult?.data?.session;
      if (session?.user) {
        setUser(session.user);
        await loadProfile(session.user.id);
      }
    } catch {
      setUser(null);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }

  async function loadProfile(userId) {
    const supabase = getSupabaseClient();

    if (!supabase) {
      setProfile(null);
      setProfileError("Supabase is not configured.");
      return null;
    }

    try {
      const { data, error } = await withTimeout(
        supabase
          .from("profiles")
          .select("*")
          .eq("id", userId)
          .single(),
        PROFILE_LOAD_TIMEOUT_MS,
        "PROFILE_TIMEOUT",
      );

      if (error) {
        setProfile(null);
        setProfileError(error.message || "Could not load profile.");
        return null;
      }

      setProfile(data);
      setProfileError("");

      if (data?.preferred_language) {
        setLanguage(data.preferred_language);
      }

      return data;
    } catch (error) {
      setProfile(null);
      setProfileError(
        error?.message === "PROFILE_TIMEOUT"
          ? "Profile load timed out. Check your connection and try again."
          : (error?.message || "Could not load profile."),
      );
      return null;
    }
  }

  async function retryLoadProfile() {
    if (!user?.id) return;
    setLoading(true);
    setProfileError("");
    try {
      await loadProfile(user.id);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();

    const supabase = getSupabaseClient();

    if (!supabase) {
      showPopup({ message: "Supabase is not configured.", variant: "error" });
      return;
    }
    setLoginLoading(true);

    const apkStatus = await evaluateNativeAndroidApkVersion();
    setApkVersionState(apkStatus);
    if (apkStatus.outdated) {
      setLoginLoading(false);
      return;
    }

    const { data, error } =
      await supabase.auth.signInWithPassword({
        email,
        password,
      });

    if (error) {
      showPopup({
        message: loginErrorMessage(error, ar),
        variant: "error",
      });

      setLoginLoading(false);
      return;
    }

    if (data?.user) {
      const profileData = await loadProfile(data.user.id);
      let signedInAtHome = false;
      let gpsBlocked = false;
      let batteryBlocked = false;

      if (
        profileData
        && shouldRequireTransactionGps(profileData.role)
      ) {
        // Keep the Auth session. MorningAttendanceGate already blocks with Retry UI
        // for battery/GPS — signing out here looked like a failed login and forced
        // repeated password entry (e.g. Parvez-style re-auth loops).
        if (await isAndroidBatteryRestricted()) {
          batteryBlocked = true;
          clearDeskModeState(data.user.id);
        } else {
          try {
            const location = await probeGpsLocationWithRetries({ attempts: 3 });
            signedInAtHome = isAtHomeDeskLocation(location, {
              latitude: profileData.home_latitude,
              longitude: profileData.home_longitude,
            });
            if (signedInAtHome) {
              // Auth session only — does not create MORNING_ATTENDANCE (field Login).
              writeDeskModeState(data.user.id, { atHome: true, fromSignIn: true });
            } else {
              clearDeskModeState(data.user.id);
            }
          } catch {
            gpsBlocked = true;
            clearDeskModeState(data.user.id);
          }
        }
      }

      setUser(data.user);
      const sessionLimit = await postSinglePlatformSession({
        accessToken: data.session?.access_token,
        platform: (await isNativeAndroidPlatform()) ? "android" : "web",
      }).catch(() => ({ revoked: 0 }));
      const signedOutOthers = Number(sessionLimit?.revoked || 0) > 0;

      if (batteryBlocked) {
        showPopup({
          title: ar ? "تم تسجيل الدخول" : "Signed in",
          message: ar
            ? "اضبط بطارية MADIBA على غير مقيد (Battery → Unrestricted) ثم اضغط تحقق مرة أخرى على الشاشة التالية."
            : "Set MADIBA battery to Unrestricted (Battery → Unrestricted), then tap Check again on the next screen.",
          variant: "warning",
        });
      } else if (gpsBlocked) {
        showPopup({
          title: ar ? "تم تسجيل الدخول" : "Signed in",
          message: ar
            ? "اسمح بالوصول إلى الموقع لهذا التطبيق ثم اضغط تحقق مرة أخرى على الشاشة التالية. لا حاجة لإعادة إدخال كلمة المرور."
            : "Allow location access for this app, then tap Check again on the next screen. You do not need to re-enter your password.",
          variant: "warning",
        });
      } else {
        showPopup({
          title: signedInAtHome
            ? (ar ? "تم الدخول للعمل من المنزل" : "Signed in for desk work")
            : (ar ? "تم تسجيل الدخول" : "Signed in"),
          message: [
            ar
              ? `مرحباً ${profileData?.salesman_name || data.user.email || ""}`.trim()
              : `Welcome, ${profileData?.salesman_name || data.user.email || "back"}!`,
            signedInAtHome
              ? (ar
                ? "هذا ليس تسجيل حضور الميدان. يمكنك العمل من المنزل الآن؛ عند الخروج من المنزل سجّل حضور الصباح أولاً."
                : "This is not field Login. You can work from home now; when you leave home, tap Morning Attendance (Login) first.")
              : "",
            signedOutOthers
              ? (ar
                ? "تم إنهاء تسجيلات الدخول الأخرى على نفس نوع الجهاز."
                : "Other sign-ins on this same platform were signed out.")
              : "",
          ].filter(Boolean).join(" "),
          variant: "success",
        });
      }
    }

    setLoginLoading(false);
  }

  async function handleLogout() {
    await requestLogout();
  }

  function handleNavigate(path) {
    router.push(path);
  }

  useEffect(() => {
    if (!user || !profile) return;

    let cancelled = false;

    async function routeAfterLogin() {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      const storage = typeof window === "undefined" ? null : window.sessionStorage;
      const catalogueReturn = readCatalogueReturn(storage);

      // Collectors punch morning attendance on the Collections screen.
      if (isCollectionOnlyAccess) {
        clearCatalogueReturn(storage);
        router.replace("/management/payment-collections");
        return;
      }

      if (isMorningAttendanceRequiredForRole(profile.role)) {
        const attendanceComplete = await hasMorningAttendanceToday(supabase, user.id);
        if (cancelled) return;
        if (!attendanceComplete) {
          // At home: stay on the dashboard for desk work (auth only, not field Login).
          const desk = readDeskModeState(user.id);
          if (isDeskModeCacheFresh(desk) || isDeskModeSignInGraceActive(desk)) {
            return;
          }
          router.replace("/management/my-day");
          return;
        }
      }

      if (catalogueReturn) {
        clearCatalogueReturn(storage);
        router.replace(catalogueReturn);
      }
    }

    routeAfterLogin();

    return () => {
      cancelled = true;
    };
  }, [user, profile, isCollectionOnlyAccess, router]);

  if (loading) {
    return (
      <main className="loginPage">
        <div className="loginCard">
          <div className="loadingText">
            Loading MADIBA SFA...
          </div>
        </div>
      </main>
    );
  }

  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return (
      <SupabaseUnavailable
        title="Supabase is not configured"
        message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to enable authentication and data access."
      />
    );
  }

  // Signed in, but profile fetch failed/timed out — do not flash the login form.
  if (user && !profile) {
    return (
      <main className="loginPage" dir={ar ? "rtl" : "ltr"}>
        <div className="loginCard">
          <div className="loadingText">
            {profileError
              || (ar ? "تعذر تحميل الملف الشخصي." : "Could not load your profile.")}
          </div>
          <button
            type="button"
            className="loginButton"
            onClick={retryLoadProfile}
            style={{ marginTop: 16 }}
          >
            {ar ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      </main>
    );
  }

  // =========================================================
  // DASHBOARD
  // =========================================================

  if (user && profile) {
    if (isCollectionOnlyAccess) {
      return (
        <main className="loginPage">
          <div className="loginCard">
            <div className="loadingText">Loading MADIBA SFA...</div>
          </div>
        </main>
      );
    }
    return (
      <MorningAttendanceGate>
      <main
        className="dashboardPage"
        dir={ar ? "rtl" : "ltr"}
      >
        <header className="dashboardHeader">

          <div className="brand">
            <div className="logo">M</div>

            <div>
              <h1>MADIBA</h1>
              <p>
                {ar
                  ? "نظام إدارة المبيعات"
                  : "Sales Force Automation"}
              </p>
            </div>
          </div>

          <div className="dashboardHeaderActions">
            <button
              className="logoutButton"
              onClick={handleLogout}
              disabled={logoutBusy}
            >
              {ar ? "تسجيل الخروج" : "Logout"}
            </button>
          </div>

        </header>

        <section className="dashboardContent">

          {(() => {
            const desk = user?.id ? readDeskModeState(user.id) : null;
            if (!isDeskModeCacheFresh(desk) && !isDeskModeSignInGraceActive(desk)) return null;
            return (
              <div className="moduleHint" style={{ marginBottom: 12 }}>
                {ar
                  ? "أنت في وضع العمل من المنزل (ليس حضور الميدان). عند مغادرة المنزل سجّل حضور الصباح أولاً."
                  : "Desk work at home (not field Login). When you leave home, tap Morning Attendance first."}
              </div>
            );
          })()}

          <div className="dashboardWelcome">

            <p className="smallText">
              {ar ? "مرحباً" : "Welcome"}
            </p>

            <h2>
              {profile.salesman_name}
            </h2>

            <div className="roleBadge">
              {profile.role?.toUpperCase()}
            </div>

          </div>

          <div className="languageDashboard">

            <button
              className={
                language === "en" ? "active" : ""
              }
              onClick={() => setLanguage("en")}
            >
              English
            </button>

            <button
              className={
                language === "ar" ? "active" : ""
              }
              onClick={() => setLanguage("ar")}
            >
              العربية
            </button>

          </div>

          <DashboardNearestCustomers moduleAccess={moduleAccess} language={language} />

          <h3 className="sectionTitle">
            {ar ? "القائمة الرئيسية" : "Main Menu"}
          </h3>

          <div className="menuGrid">
            {dashboardModules.map((item) => (
              <button
                key={item.moduleKey}
                type="button"
                className="menuCard"
                onClick={() => handleNavigate(item.href)}
              >
                <div className="menuIcon">{item.icon}</div>
                <strong>{item.title}</strong>
                <span>{item.subtitle}</span>
              </button>
            ))}

            {hasManagementAccess && (
              <button
                type="button"
                className="menuCard adminCard"
                onClick={() => handleNavigate("/management")}
              >
                <div className="menuIcon">⚙️</div>
                <strong>{ar ? "الإدارة" : "Management"}</strong>
                <span>
                  {ar
                    ? "لوحة تحكم الإدارة"
                    : "Management control panel"}
                </span>
              </button>
            )}
          </div>

        </section>

      </main>
      {logoutDialog}
      </MorningAttendanceGate>
    );
  }

  // =========================================================
  // LOGIN
  // =========================================================

  if (apkVersionState?.outdated) {
    return (
      <AndroidApkUpdateRequired
        currentVersion={apkVersionState.current}
        minimum={apkVersionState.minimum}
        checking={checkingApkVersion}
        onRecheck={async () => {
          setCheckingApkVersion(true);
          const result = await evaluateNativeAndroidApkVersion();
          setApkVersionState(result);
          setCheckingApkVersion(false);
        }}
      />
    );
  }

  return (
    <main
      className="loginPage"
      dir={ar ? "rtl" : "ltr"}
    >
      <div className="loginCard">

        <div className="brand">

          <div className="logo">M</div>

          <div>
            <h1>MADIBA</h1>
            <p>
              {ar
                ? "نظام إدارة المبيعات"
                : "Sales Force Automation"}
            </p>
          </div>

        </div>

        <div className="languageSelector">

          <button
            className={
              language === "en" ? "active" : ""
            }
            onClick={() => setLanguage("en")}
          >
            English
          </button>

          <button
            className={
              language === "ar" ? "active" : ""
            }
            onClick={() => setLanguage("ar")}
          >
            العربية
          </button>

        </div>

        <div className="welcome">

          <h2>
            {ar ? "مرحباً بك" : "Welcome back"}
          </h2>

          <p>
            {ar
              ? "سجل الدخول إلى حساب المبيعات الخاص بك"
              : "Sign in to your sales account"}
          </p>

        </div>

        <form onSubmit={handleLogin}>

          <label>
            {ar ? "البريد الإلكتروني" : "Email"}
          </label>

          <input
            type="email"
            value={email}
            onChange={(e) =>
              setEmail(e.target.value)
            }
            placeholder={
              ar
                ? "أدخل البريد الإلكتروني"
                : "Enter your email"
            }
            required
          />

          <label>
            {ar ? "كلمة المرور" : "Password"}
          </label>

          <input
            type="password"
            value={password}
            onChange={(e) =>
              setPassword(e.target.value)
            }
            placeholder={
              ar
                ? "أدخل كلمة المرور"
                : "Enter your password"
            }
            required
          />

          <button
            className="loginButton"
            type="submit"
            disabled={loginLoading}
          >
            {loginLoading
              ? ar
                ? "جارٍ تسجيل الدخول..."
                : "Signing in..."
              : ar
              ? "تسجيل الدخول"
              : "Sign In"}
          </button>

        </form>

        <div className="footer">
          MADIBA KSA
        </div>

      </div>
    </main>
  );
}
