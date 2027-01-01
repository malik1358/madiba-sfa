import { notFound } from "next/navigation";
import { isNonProductionAppEnv } from "../lib/appEnvironment";
import { ACTIVE_PALETTE } from "../lib/themePalettes";
import UiPreviewClient from "./UiPreviewClient";

export default async function UiPreviewPage({ searchParams }) {
  if (!isNonProductionAppEnv()) notFound();
  const params = await searchParams;
  return (
    <UiPreviewClient
      palette={params?.palette || ACTIVE_PALETTE}
      screen={params?.screen || "home"}
    />
  );
}
