"use client";

import { useSyncExternalStore } from "react";

export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const lists = new WeakMap<Window["matchMedia"], Map<string, MediaQueryList>>();
function mediaList(query: string) {
  let byQuery = lists.get(window.matchMedia);
  if (!byQuery) lists.set(window.matchMedia, (byQuery = new Map()));
  let list = byQuery.get(query);
  if (!list) byQuery.set(query, (list = window.matchMedia(query)));
  return list;
}

export const prefersReducedMotion = () => mediaList(REDUCED_MOTION).matches;

export function useMedia<Server extends boolean | null>(query: string, onServer: Server) {
  return useSyncExternalStore<boolean | Server>(
    (onChange) => {
      const mq = mediaList(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => mediaList(query).matches,
    () => onServer,
  );
}

export const useReducedMotion = () => useMedia(REDUCED_MOTION, false);
