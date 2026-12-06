"use client";
import { createContext, useContext } from "react";

export type SdkState = "loading" | "ready" | "unavailable";
export const MiniAppSdkContext = createContext<SdkState>("loading");
export function useMiniAppSdkState(): SdkState {
  return useContext(MiniAppSdkContext);
}
