import { notFound } from "next/navigation";
import { isNonProductionAppEnv } from "../lib/appEnvironment";
import UiPreviewClient from "./UiPreviewClient";

export default async function UiPreviewPage({ searchParams }) {
  if (!isNonProductionAppEnv()) notFound();
  const params = await searchParams;
  return (
    <UiPreviewClient
      palette={params?.palette || "current"}
      screen={params?.screen || "home"}
    />
  );
}
