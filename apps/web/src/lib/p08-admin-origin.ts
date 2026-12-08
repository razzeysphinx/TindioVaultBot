import type { NextRequest } from "next/server";
import { getEnv } from "@tindiovault/core";

export function validP08AdminOrigin(method:string,origin:string|null,fetchSite:string|null,configured:string,allowMissing=false):boolean {
  if(["GET","HEAD","OPTIONS"].includes(method.toUpperCase()))return true;
  if(fetchSite && fetchSite!=="same-origin" && fetchSite!=="none")return false;
  if(!origin)return allowMissing;
  try { const expected=new URL(configured).origin; return origin===expected; } catch {return false;}
}
export function checkP08AdminOrigin(req:NextRequest):boolean {
  const env=getEnv();
  // No Host, X-Forwarded-Host, X-Forwarded-For or arbitrary origin trust.
  // Only disposable E2E runner explicitly enables missing-Origin calls on loopback.
  const allowMissing=env.NODE_ENV!=="production"&&env.P08_TEST_ALLOW_MISSING_ORIGIN&&
    ["127.0.0.1","localhost","[::1]"].includes(new URL(env.NEXT_PUBLIC_APP_URL).hostname)&&
    ["127.0.0.1","localhost","[::1]"].includes(req.nextUrl.hostname);
  return validP08AdminOrigin(req.method,req.headers.get("origin"),req.headers.get("sec-fetch-site"),env.NEXT_PUBLIC_APP_URL,allowMissing);
}
