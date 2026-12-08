import { NextResponse,type NextRequest } from "next/server";
import { readP08OperationalHealth } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS,requireAdminSession,jsonError } from "@/lib/server-auth";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest){
  const auth=await requireAdminSession(req,"supplier:read");if(auth.error)return auth.error;
  try{return NextResponse.json(await readP08OperationalHealth(getPrisma()),{headers:NO_STORE_HEADERS});}
  catch{return jsonError(503,"HEALTH_UNAVAILABLE","Operational health unavailable");}
}
