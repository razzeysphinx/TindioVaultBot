// Disposable CI fixture only. Creates synthetic records directly; zero provider calls.
import {createPrismaClient,seedDatabase,encryptDeliveryData} from '../packages/db/dist/index.js';
import {pgEnv,requireApproval} from './p08-backup-common.mjs';
let prisma;
try{
  requireApproval('BACKUP');const pg=pgEnv(process.env.P08_BACKUP_DATABASE_URL,'backup');
  if(!/^tindiovault_p08_fixture_/.test(pg.db)||pg.host!=='127.0.0.1')throw Error('Only disposable loopback fixture');
  prisma=createPrismaClient(process.env.P08_BACKUP_DATABASE_URL);
  const id=await prisma.$queryRaw`SELECT current_database() AS db`;if(id[0]?.db!==pg.db)throw Error('Wrong fixture');
  if(await prisma.user.count()!==0)throw Error('Fixture must be empty');
  await seedDatabase(prisma,{includeDemoProducts:true});
  const user=await prisma.user.create({data:{telegramId:'990080000000',username:'p08_disposable_fixture'}});
  const settings=await prisma.businessSetting.findUniqueOrThrow({where:{id:'default'}});
  const revision=await prisma.termsRevision.findUniqueOrThrow({where:{version:settings.termsVersion}});
  const receipt=await prisma.termsAcceptance.create({data:{userId:user.id,revisionId:revision.id,source:'MINIAPP'}});
  const product=await prisma.product.findFirstOrThrow({where:{supplierSource:'mock',isActive:true}});
  const order=await prisma.order.create({data:{orderNumber:'TV-P08-RESTORE-FIXTURE',userId:user.id,status:'FULFILLED',source:'MINIAPP',totalXtr:100,xtrUsdPayoutRate:0.013,estimatedGrossUsd:1.3,estimatedSupplierCostUsd:0.5,estimatedProfitUsd:0.8,invoicePayload:'p08-fixture-invoice',idempotencyKey:'p08-fixture-idempotency',acceptedTermsVersion:revision.version,termsAcceptanceId:receipt.id,paidAt:new Date(),fulfilledAt:new Date(),items:{create:{productId:product.id,productTitleSnapshot:product.title,skuSnapshot:product.sku,deliveryModeSnapshot:product.deliveryMode,quantity:1,unitPriceXtr:100,unitSupplierCostUsd:0.5,lineTotalXtr:100}}}});
  await prisma.orderDelivery.create({data:{orderId:order.id,deliverySummary:'Synthetic recovery fixture',...encryptDeliveryData({codes:['P08-TEST-NOT-A-REAL-KEY']})}});
  await prisma.paymentTransaction.create({data:{orderId:order.id,amountXtr:100,status:'VERIFIED',telegramPaymentChargeId:'DEV-SIM-P08-FIXTURE',idempotencyKey:'p08-fixture-payment',verifiedAt:new Date()}});
  await prisma.supportTicket.create({data:{ticketNumber:'P08-TICKET-FIXTURE',userId:user.id,orderId:order.id,category:'DELIVERY',subject:'Synthetic recovery fixture'}});
  await prisma.auditLog.create({data:{actorType:'SYSTEM',actorId:'p08-fixture',action:'P08_RECOVERY_FIXTURE',targetType:'Order',targetId:order.id}});
  console.log('P08_RECOVERY_FIXTURE_CREATED');
}catch{console.error('P08_RECOVERY_FIXTURE_FAILED');process.exitCode=1;}finally{await prisma?.$disconnect();}
