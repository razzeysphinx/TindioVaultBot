import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { PrismaClient, Prisma } from "@tindiovault/db";
import type { AdminSessionPayload } from "./admin-auth.js";

export const P08_SESSION_TTL_SECONDS = 12 * 60 * 60;
const TOKEN_PATTERN=/^[A-Za-z0-9_-]{43}$/;
export function hashP08Session(token:string):string { return createHash("sha256").update(token).digest("hex"); }
// Always perform one bounded asynchronous scrypt for an existing or unknown account.
export async function verifyP08Password(password:string, storedHash?:string):Promise<boolean> {
  const parts=storedHash?.split(":")??[];
  const valid=parts.length===3&&parts[0]==="scrypt"&&/^[a-f0-9]{32}$/i.test(parts[1]??"")&&/^[a-f0-9]{128}$/i.test(parts[2]??"");
  const salt=valid?parts[1]!:"00000000000000000000000000000000";
  const expected=Buffer.from(valid?parts[2]!:"0".repeat(128),"hex");
  if(Buffer.byteLength(password,"utf8")>512) return false;
  const actual=await new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,64,(err,buf)=>err?reject(err):resolve(buf)));
  return timingSafeEqual(actual,expected)&&valid;
}
export async function issueP08Session(tx:Prisma.TransactionClient, adminId:string, epoch:number):Promise<string> {
  const token=randomBytes(32).toString("base64url");
  // Hold the operator row while issuing; epoch comparison also catches concurrent credential changes.
  await tx.$queryRaw`SELECT "id" FROM "AdminUser" WHERE "id"=${adminId} FOR UPDATE`;
  const current=await tx.adminUser.findUnique({where:{id:adminId},select:{isActive:true,sessionEpoch:true}});
  if(!current?.isActive||current.sessionEpoch!==epoch) throw new Error("Session issuance rejected");
  await tx.adminSession.deleteMany({where:{adminId,expiresAt:{lte:new Date()}}});
  // Max 10 active sessions per admin; revoke oldest ones, never store raw bearer token.
  const excess=await tx.adminSession.findMany({where:{adminId},orderBy:[{createdAt:"desc"},{tokenHash:"desc"}],skip:9,select:{tokenHash:true}});
  if(excess.length) await tx.adminSession.deleteMany({where:{tokenHash:{in:excess.map(x=>x.tokenHash)}}});
  await tx.adminSession.create({data:{tokenHash:hashP08Session(token),adminId,authEpoch:epoch,expiresAt:new Date(Date.now()+P08_SESSION_TTL_SECONDS*1000)}});
  return token;
}
export async function resolveP08Session(db:Pick<PrismaClient,"adminSession">, token:string|undefined|null):Promise<AdminSessionPayload|null> {
  if(!token||!TOKEN_PATTERN.test(token))return null;
  const row=await db.adminSession.findUnique({where:{tokenHash:hashP08Session(token)},select:{authEpoch:true,createdAt:true,expiresAt:true,admin:{select:{id:true,email:true,name:true,role:true,isActive:true,sessionEpoch:true}}}});
  if(!row||row.expiresAt.getTime()<=Date.now()||!row.admin.isActive||row.authEpoch!==row.admin.sessionEpoch)return null;
  return {sub:row.admin.id,email:row.admin.email,name:row.admin.name,role:row.admin.role,iat:Math.floor(row.createdAt.getTime()/1000),exp:Math.floor(row.expiresAt.getTime()/1000)};
}
export async function revokeP08Session(db:Pick<PrismaClient,"adminSession">,token:string|undefined|null):Promise<void> {
  if(token&&TOKEN_PATTERN.test(token))await db.adminSession.deleteMany({where:{tokenHash:hashP08Session(token)}});
}
