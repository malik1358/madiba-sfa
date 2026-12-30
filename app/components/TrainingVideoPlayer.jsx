"use client";

import { useEffect, useRef, useState } from "react";
import { translate } from "../lib/appLanguage";
import {
  TRAINING_LANGUAGES,
  formatTrainingDuration,
  normalizeTrainingLanguage,
  trainingVideoFiles,
} from "../lib/trainingVideos";
import { claimUnsavedEntry } from "../lib/unsavedEntryGuard";

const TEXT = {
  videoLanguage: { en: "Video language", ar: "لغة الفيديو" },
  playError: {
    en: "The video could not be played. Check your internet and try again.",
    ar: "تعذر تشغيل الفيديو. تحقق من الإنترنت وحاول مرة أخرى.",
  },
};

const VIDEO_LANGUAGE_LABELS = { ar: "العربية", en: "English" };

export default function TrainingVideoPlayer({ video, language }) {
  const t = translate(language, TEXT);
  const [videoLanguage, setVideoLanguage] = useState("");
  const [failed, setFailed] = useState(false);
  const releaseRef = useRef(null);
  const selected = videoLanguage || normalizeTrainingLanguage(language);
  const { src, poster } = trainingVideoFiles(video, selected);

  // A new app build reloads idle screens. Hold that while a video is playing.
  function hold() {
    releaseRef.current ||= claimUnsavedEntry();
  }
  function release() {
    releaseRef.current?.();
    releaseRef.current = null;
  }
  useEffect(() => release, [src]);

  return (
    <>
      <h2>{video.title[language] || video.title.en}</h2>
      <p className="moduleHint">{video.description[language] || video.description.en}</p>
      <div className="trainingLanguages" role="group" aria-label={t("videoLanguage")}>
        {TRAINING_LANGUAGES.map((code) => (
          <button
            key={code}
            type="button"
            className={`trainingLanguage${selected === code ? " trainingLanguage--active" : ""}`}
            aria-pressed={selected === code}
            onClick={() => {
              setVideoLanguage(code);
              setFailed(false);
            }}
          >
            {VIDEO_LANGUAGE_LABELS[code]} · {formatTrainingDuration(video.seconds[code])}
          </button>
        ))}
      </div>
      <video
        key={src}
        className="trainingVideo"
        src={src}
        poster={poster}
        controls
        playsInline
        preload="none"
        aria-label={video.title[selected]}
        onPlay={(event) => {
          setFailed(false);
          document.querySelectorAll("video.trainingVideo").forEach((other) => {
            if (other !== event.currentTarget) other.pause();
          });
          hold();
        }}
        onPause={release}
        onEnded={release}
        onError={() => {
          release();
          setFailed(true);
        }}
      />
      {failed ? <p className="moduleHint" role="alert" style={{ color: "#9b1c1c" }}>{t("playError")}</p> : null}
    </>
  );
}
