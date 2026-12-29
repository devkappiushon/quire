import { libraryName, typeById } from "./catalog";
import type { CatalogComponent } from "./catalog/schema";
import { UI_SDK_DOCS, engineName, uiSdkParts } from "./engine";
import type { CardResult, FullResult } from "./mcpShapes";
import { triggerById } from "./motion";

export function card(c: CatalogComponent): CardResult {
  return {
    id: c.id,
    title: c.title,
    library: libraryName(c),
    type: typeById(c.type).name,
    ...(c.triggers.length ? { motion: c.triggers.map((t) => triggerById(t)?.name ?? t) } : {}),
    ...(c.tech.length ? { tech: c.tech } : {}),
    ...(c.engine ? { engine: engineName(c.engine) } : {}),
    ...(c.description ? { description: c.description } : {}),
    ...(c.note ? { note: c.note } : {}),
    docs: c.docs,
    ...(c.install ? { install: c.install } : {}),
  };
}

export function full(c: CatalogComponent, base: string): FullResult {
  return {
    ...card(c),
    ...(c.category ? { siteCategory: c.category } : {}),
    ...(c.dependencies?.length ? { dependencies: c.dependencies } : {}),
    ...(c.preview ? { preview: c.preview.startsWith("/") ? `${base}${c.preview}` : c.preview } : {}),
    ...(c.live ? { liveDemo: `${base}${c.live.src}` } : {}),
    sourceAvailable: Boolean(c.item || (c.repo && c.files?.length)),
    ...uiSdk(c),
  };
}

function uiSdk(c: CatalogComponent) {
  const parts = uiSdkParts(c);
  if (!parts.length || c.engine === "ui-sdk") return {};
  return {
    rebuildWithUiSdk: {
      imports: parts.map((p) => `@ui-sdk/react/${p}`),
      docs: UI_SDK_DOCS,
      how: `Keep the look and motion of this reference and take the behavior (focus, keyboard, dismissal, ARIA) from UI SDK${c.engine ? ` instead of ${engineName(c.engine)}` : ""}.`,
    },
  };
}
