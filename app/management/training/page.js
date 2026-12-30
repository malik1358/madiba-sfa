"use client";

import Link from "next/link";
import AppLanguageSwitch from "../../components/AppLanguageSwitch";
import TrainingVideoPlayer from "../../components/TrainingVideoPlayer";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { translate, useAppLanguage } from "../../lib/appLanguage";
import { MODULES, localizedModuleLabel } from "../../lib/moduleAccess";
import { trainingVideosForAccess } from "../../lib/trainingVideos";

const TEXT = {
  title: { en: "Training Videos", ar: "فيديوهات التدريب" },
  subtitle: {
    en: "Short videos that show how to use the app. Watch them any time.",
    ar: "فيديوهات قصيرة تشرح طريقة استخدام التطبيق. شاهدها في أي وقت.",
  },
  dashboard: { en: "← Dashboard", ar: "← الرئيسية" },
  loading: { en: "Loading...", ar: "جاري التحميل..." },
  signIn: { en: "Please sign in to watch the training videos.", ar: "يرجى تسجيل الدخول لمشاهدة فيديوهات التدريب." },
  login: { en: "Go to login", ar: "تسجيل الدخول" },
  empty: { en: "There are no training videos for your screens yet.", ar: "لا توجد فيديوهات تدريب لشاشاتك حتى الآن." },
  openScreen: { en: "Open", ar: "فتح" },
};

export default function TrainingVideosPage() {
  const { language, dir, setLanguage } = useAppLanguage();
  const t = translate(language, TEXT);
  const { access, loading, signedIn } = useModuleAccess();
  const videos = signedIn ? trainingVideosForAccess(access) : [];

  return (
    <main className="modulePage" dir={dir}>
      <div className="moduleShell">
        <div className="moduleHeader">
          <div>
            <p className="moduleEyebrow">MADIBA SFA</p>
            <h1>{t("title")}</h1>
            <p className="moduleSubtitle">{t("subtitle")}</p>
          </div>
          <div className="moduleHeaderMeta">
            <AppLanguageSwitch language={language} setLanguage={setLanguage} />
            <Link href="/" className="moduleBackLink">{t("dashboard")}</Link>
          </div>
        </div>

        {loading ? <div className="moduleLoading">{t("loading")}</div> : null}
        {!loading && !signedIn ? (
          <section className="moduleSection">
            <p className="moduleHint">{t("signIn")}</p>
            <Link href="/" className="moduleInlineButton moduleActionButton">{t("login")}</Link>
          </section>
        ) : null}
        {!loading && signedIn && videos.length === 0 ? <div className="moduleHint">{t("empty")}</div> : null}

        <div className="trainingGrid">
          {!loading && videos.map((video) => (
            <section key={video.id} className="moduleSection trainingCard" id={video.id}>
              <TrainingVideoPlayer video={video} language={language} />
              {video.moduleKeys.filter((key) => access.canAccess(key)).slice(0, 1).map((key) => (
                <Link key={key} href={MODULES[key].href} className="moduleInlineButton moduleActionButton">
                  {t("openScreen")}: {localizedModuleLabel(key, language)}
                </Link>
              ))}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
