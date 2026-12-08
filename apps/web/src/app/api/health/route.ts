import { NextResponse } from "next/server";
import { getEnv,pingSharedQuotaRedis } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { NO_STORE_HEADERS } from "@/lib/server-auth";
export const dynamic="force-dynamic";
export async function GET(){
  try{const env=getEnv();await getPrisma().$queryRaw`SELECT 1`;
    if(env.NODE_ENV==="production"||env.QUEUE_MODE==="bullmq")await pingSharedQuotaRedis(env.REDIS_URL);
    return NextResponse.json({ok:true,service:"tindiovault-web",timestamp:new Date().toISOString()},{headers:NO_STORE_HEADERS});
  }catch{return NextResponse.json({ok:false,service:"tindiovault-web",error:"Readiness check failed"},{status:503,headers:NO_STORE_HEADERS});}
}
