import { NextResponse,type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE_NAME,getEnv,isAdminAccessDisabled,revokeP08Session } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS,jsonError,enforceRateLimit } from "@/lib/server-auth";
import { checkP08AdminOrigin } from "@/lib/p08-admin-origin";
export async function POST(req:NextRequest){
  const env=getEnv();if(isAdminAccessDisabled(env))return jsonError(404,"NOT_FOUND","Not found");
  if(!checkP08AdminOrigin(req))return jsonError(403,"CSRF_ORIGIN","Request origin not permitted");
  const limited=await enforceRateLimit("admin:logout:global",120,60_000);if(limited)return limited;
  try{await revokeP08Session(getPrisma(),req.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);}
  catch{return jsonError(503,"LOGOUT_UNAVAILABLE","Unable to revoke session; retry logout");}
  const res=NextResponse.json({ok:true},{headers:NO_STORE_HEADERS});
  res.cookies.set(ADMIN_SESSION_COOKIE_NAME,"",{httpOnly:true,sameSite:"strict",secure:env.NODE_ENV==="production",path:"/",maxAge:0});return res;
}
