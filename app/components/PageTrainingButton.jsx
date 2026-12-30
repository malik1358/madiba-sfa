"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { translate } from "../lib/appLanguage";
import { MODULES } from "../lib/moduleAccess";
import { trainingVideosForAccess, trainingVideosForPath } from "../lib/trainingVideos";
import TrainingVideoPlayer from "./TrainingVideoPlayer";

const TEXT = {
  button: { en: "Training", ar: "تدريب" },
  buttonLabel: { en: "Training video for this page", ar: "فيديو تدريب لهذه الصفحة" },
  noneTitle: { en: "No video for this page yet", ar: "لا يوجد فيديو لهذه الصفحة بعد" },
  none: { en: "Here are the videos for other screens.", ar: "هذه فيديوهات الشاشات الأخرى." },
  close: { en: "Close", ar: "إغلاق" },
};

/** Plays in a pop-up so an unfinished order or visit on the page is not lost. */
export default function PageTrainingButton({ access, pathname, language, dir }) {
  const [open, setOpen] = useState(false);
  const t = translate(language, TEXT);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (pathname === "/" || pathname === MODULES.training.href) return null;
  const pageVideos = trainingVideosForPath(access, pathname);
  const otherVideos = pageVideos.length === 0 ? trainingVideosForAccess(access) : [];

  return (
    <>
      <button
        type="button"
        className="appMainNavTraining"
        aria-label={t("buttonLabel")}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">🎬</span> {t("button")}
      </button>
      {open ? createPortal(
        <div className="moduleModalOverlay trainingOverlay" dir={dir} onClick={(event) => event.target === event.currentTarget && setOpen(false)}>
          <div className="moduleModal trainingModal" role="dialog" aria-modal="true" aria-label={t("buttonLabel")}>
            <button type="button" className="modulePrimaryButton" autoFocus onClick={() => setOpen(false)}>✕ {t("close")}</button>
            {pageVideos.length === 0 ? (
              <div>
                <h2>{t("noneTitle")}</h2>
                {otherVideos.length > 0 ? <p className="moduleHint">{t("none")}</p> : null}
              </div>
            ) : null}
            {[...pageVideos, ...otherVideos].map((video) => (
              <div key={video.id} className="trainingCard">
                <TrainingVideoPlayer video={video} language={language} />
              </div>
            ))}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
