import type { PrismaClient } from "@tindiovault/db";
import { getEnv } from "../config/env.js";
export function classifyP08Heartbeat(last:Date|null,now=Date.now()):"healthy"|"stale"|"missing"|"clock_skew"{
  if(!last)return "missing";const age=now-last.getTime();if(!Number.isFinite(age)||age< -30_000)return "clock_skew";return age>120_000?"stale":"healthy";
}
export async function readP08OperationalHealth(db:PrismaClient){
  const env=getEnv();const now=Date.now();const stale=new Date(now-120_000);
  const [heartbeat,sync,queued,uncertain,refunds,duplicates,notifications,outbox,settings]=await Promise.all([
    db.workerHeartbeat.findUnique({where:{id:"worker-primary"},select:{lastSeenAt:true}}),
    db.supplierSyncLog.findFirst({where:{adapterMode:env.SUPPLIER_ADAPTER_MODE,status:{in:["SUCCEEDED","FAILED"]}},orderBy:{startedAt:"desc"},select:{finishedAt:true,status:true}}),
    db.order.count({where:{status:{in:["PAID_VERIFIED","FULFILLMENT_QUEUED"]},updatedAt:{lt:stale}}}),
    db.order.count({where:{OR:[{status:"UNCERTAIN"},{requiresManualReview:true}]}}),
    db.refundRequest.count({where:{status:"UNCERTAIN"}}),
    db.duplicatePaymentReview.count({where:{resolvedAt:null}}),
    db.deliveryNotification.count({where:{sentAt:null,nextAttemptAt:{lt:stale}}}),
    db.fulfillmentOutbox.count({where:{dispatchedAt:null,createdAt:{lt:stale}}}),
    db.businessSetting.findUnique({where:{id:"default"},select:{livePaymentsEnabled:true,liveSupplierPurchasesEnabled:true}})
  ]);
  const worker=env.QUEUE_MODE==="inline"?"not_required":classifyP08Heartbeat(heartbeat?.lastSeenAt??null,now);
  const syncAge=sync?.finishedAt?now-sync.finishedAt.getTime():null;
  const catalog=sync?.status==="FAILED"?"failed":syncAge===null?"missing":syncAge< -30_000?"clock_skew":syncAge>env.SUPPLIER_MAX_CATALOG_AGE_SECONDS*1000?"stale":"healthy";
  const unsafe=env.TINDIOVAULT_MOCK_STAGING&&(!settings||settings.livePaymentsEnabled||settings.liveSupplierPurchasesEnabled);
  const attention=Boolean(unsafe||!["healthy","not_required"].includes(worker)||catalog!=="healthy"||queued+uncertain+refunds+duplicates+notifications+outbox>0);
  return {ok:!attention,worker,catalog,unsafeMockSettings:unsafe,stalePaidOrders:queued,manualReviewOrders:uncertain,uncertainRefunds:refunds,duplicateReviews:duplicates,staleNotifications:notifications,staleOutbox:outbox,checkedAt:new Date(now).toISOString()};
}
