import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ADMIN_SESSION_COOKIE_NAME,getEnv,isAdminAccessDisabled,getRolePermissions,recordAuditLog,issueP08Session,verifyP08Password,P08_SESSION_TTL_SECONDS } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { enforceRateLimit,jsonError,readBoundedJson,NO_STORE_HEADERS } from "@/lib/server-auth";
import { checkP08AdminOrigin } from "@/lib/p08-admin-origin";

const loginSchema=z.object({email:z.string().trim().email().max(254),password:z.string().min(6).max(128)});
export async function POST(req:NextRequest){
  const env=getEnv();
  if(isAdminAccessDisabled(env))return jsonError(404,"NOT_FOUND","Not found");
  if(!checkP08AdminOrigin(req))return jsonError(403,"CSRF_ORIGIN","Request origin not permitted");
  const globalLimit=await enforceRateLimit("admin:login:global",60,60_000); if(globalLimit)return globalLimit;
  const raw=await readBoundedJson(req,16*1024);if(!raw.ok)return raw.error;
  const parsed=loginSchema.safeParse(raw.data);if(!parsed.success)return jsonError(400,"LOGIN_ERROR","Invalid login request");
  const email=parsed.data.email.toLowerCase();
  const accountLimit=await enforceRateLimit(`admin:login:account:${email}`,15,60_000);if(accountLimit)return accountLimit;
  const prisma=getPrisma();
  try{
    const admin=await prisma.adminUser.findUnique({where:{email}});
    const good=await verifyP08Password(parsed.data.password,admin?.isActive?admin.passwordHash:undefined);
    if(!admin?.isActive||!good){
      await recordAuditLog(prisma,{actorType:"ADMIN",actorId:admin?.id??"unknown",action:"ADMIN_LOGIN_FAILED",targetType:"AdminUser",targetId:admin?.id??"unknown"});
      return jsonError(401,"INVALID_CREDENTIALS","Invalid email or password");
    }
    const token=await prisma.$transaction(async tx=>{
      const issued=await issueP08Session(tx,admin.id,admin.sessionEpoch);
      await tx.adminUser.update({where:{id:admin.id},data:{lastLoginAt:new Date()}});
      await recordAuditLog(tx,{actorType:"ADMIN",actorId:admin.id,actorRole:admin.role,action:"ADMIN_LOGIN_SUCCESS",targetType:"AdminUser",targetId:admin.id});
      return issued;
    });
    const res=NextResponse.json({ok:true,admin:{id:admin.id,email:admin.email,name:admin.name,role:admin.role,permissions:getRolePermissions(admin.role)}},{headers:NO_STORE_HEADERS});
    res.cookies.set(ADMIN_SESSION_COOKIE_NAME,token,{httpOnly:true,sameSite:"strict",secure:env.NODE_ENV==="production",path:"/",maxAge:P08_SESSION_TTL_SECONDS});
    return res;
  }catch{return jsonError(503,"LOGIN_UNAVAILABLE","Sign-in temporarily unavailable");}
}
