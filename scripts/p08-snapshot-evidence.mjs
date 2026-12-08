// PostgreSQL 16 read-only snapshot evidence. No identifiers from business rows are emitted.
import {createInterface} from 'node:readline';
import {child,wait} from './p08-backup-common.mjs';
const migrations=['0001_init','0002_stock_lara_phase2','0003_checkout_safety','0004_financial_reconciliation','0005_versioned_terms','0006_admin_reliability'];
const tables=['User','AdminUser','Category','Product','CartItem','Order','OrderItem','OrderDelivery','PaymentTransaction','RefundRequest','SupplierOrderAttempt','SupplierSyncLog','SupplierSyncCursor','FulfillmentOutbox','DeliveryNotification','DuplicatePaymentReview','WorkerHeartbeat','SupportTicket','TicketMessage','BusinessSetting','AuditLog','BusinessReport','CheckoutRequestAlias','TermsRevision','TermsAcceptance','_prisma_migrations'];
export async function withSnapshot(pg,operation){
  const p=child('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1'],{...pg.env,PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=1260000'},['pipe','pipe','ignore']);
  const done=wait(p,'snapshot psql');done.catch(()=>{});
  const lines=createInterface({input:p.stdout,crlfDelay:Infinity});const it=lines[Symbol.asyncIterator]();
  async function next(){let timer;try{const r=await Promise.race([it.next(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Snapshot query deadline')),35000)})]);if(r.done||r.value.length>65536)throw Error('Snapshot session failed');return r.value;}finally{clearTimeout(timer)}}
  async function sql(statement){p.stdin.write(statement+';\n');return next()}
  try{
    p.stdin.write('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n');
    const snapshot=await sql('SELECT pg_export_snapshot()');
    if(!/^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$/.test(snapshot))throw Error('Invalid snapshot');
    const identity=JSON.parse(await sql("SELECT json_build_object('db',current_database(),'major',current_setting('server_version_num')::int/10000,'systemId',(SELECT system_identifier::text FROM pg_control_system()),'capturedAt',to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'))::text"));
    if(identity.db!==pg.db||identity.major!==16||!/^\d+$/.test(identity.systemId))throw Error('Unexpected PostgreSQL identity');
    const result=await operation({snapshot,identity,sql});
    p.stdin.end('ROLLBACK;\n\\q\n');await done;return result;
  }catch{p.stdin.destroy();p.kill();await done.catch(()=>{});throw Error('Snapshot operation failed')}finally{lines.close()}
}
export async function captureEvidence(sql,{hosted=false}={}){
  const history=JSON.parse(await sql(`SELECT COALESCE(json_agg(json_build_object('name',migration_name,'checksum',checksum) ORDER BY migration_name),'[]'::json)::text FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`));
  if(!Array.isArray(history)||![5,6].includes(history.length)||hosted&&history.length!==5||history.some((m,i)=>m.name!==migrations[i]||!/^[a-f0-9]{64}$/.test(m.checksum)))throw Error('Unexpected migration history');
  if(await sql('SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL')!=='0')throw Error('Unresolved migration');
  const names=history.length===6?[...tables,'AdminSession']:tables;
  const mock=await sql(`SELECT CASE WHEN EXISTS(SELECT 1 FROM public."BusinessSetting" WHERE id='default') AND NOT EXISTS(SELECT 1 FROM public."BusinessSetting" WHERE "livePaymentsEnabled" OR "liveSupplierPurchasesEnabled") AND NOT EXISTS(SELECT 1 FROM public."Product" WHERE "supplierSource" IS DISTINCT FROM 'mock') AND NOT EXISTS(SELECT 1 FROM public."PaymentTransaction" WHERE "telegramPaymentChargeId" NOT LIKE 'DEV-SIM-%') AND NOT EXISTS(SELECT 1 FROM public."DuplicatePaymentReview" WHERE "telegramChargeId" NOT LIKE 'DEV-SIM-%') AND NOT EXISTS(SELECT 1 FROM public."RefundRequest" WHERE "telegramChargeId" IS NOT NULL AND "telegramChargeId" NOT LIKE 'DEV-SIM-%') AND NOT EXISTS(SELECT 1 FROM public."SupplierOrderAttempt" WHERE "supplierOrderId" IS NOT NULL AND "supplierOrderId" NOT LIKE 'MOCK-ORD-%') AND NOT EXISTS(SELECT 1 FROM public."Order" WHERE "supplierOrderId" IS NOT NULL AND "supplierOrderId" NOT LIKE 'MOCK-ORD-%') AND NOT EXISTS(SELECT 1 FROM public."SupplierSyncLog" WHERE "adapterMode" IS DISTINCT FROM 'mock') THEN 'MOCK_OK' ELSE 'BLOCKED' END`);
  if(mock!=='MOCK_OK')throw Error('Refusing non-mock or ambiguous evidence');
  const counts=JSON.parse(await sql(`SELECT json_build_object(${names.map(n=>`'${n}',(SELECT count(*)::text FROM public."${n}")`).join(',')})::text`));
  const totals=JSON.parse(await sql(`SELECT json_build_object('orderXtr',(SELECT coalesce(sum("totalXtr"),0)::text FROM public."Order"),'paymentXtr',(SELECT coalesce(sum("amountXtr"),0)::text FROM public."PaymentTransaction"),'verifiedXtr',(SELECT coalesce(sum("amountXtr"),0)::text FROM public."PaymentTransaction" WHERE status='VERIFIED'),'refundXtr',(SELECT coalesce(sum("refundedXtr"),0)::text FROM public."RefundRequest"),'duplicateXtr',(SELECT coalesce(sum("amountXtr"),0)::text FROM public."DuplicatePaymentReview"),'realizedRevenue',(SELECT coalesce(sum("realizedRevenueUsd"),0)::text FROM public."Order"),'realizedCost',(SELECT coalesce(sum("realizedSupplierCostUsd"),0)::text FROM public."Order"),'realizedRefund',(SELECT coalesce(sum("realizedRefundUsd"),0)::text FROM public."Order"))::text`));
  // Hash schema constraint and index definitions; exclude OIDs and owner names.
  const schemaHash=await sql(`SELECT encode(sha256(convert_to(coalesce(string_agg(def,E'\\n' ORDER BY def COLLATE "C"),''),'UTF8')),'hex') FROM (SELECT c.relname||':'||k.conname||':'||pg_get_constraintdef(k.oid,true)||':'||k.convalidated::text AS def FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' UNION ALL SELECT tablename||':'||indexname||':'||indexdef FROM pg_indexes WHERE schemaname='public') d`);
  if(!/^[a-f0-9]{64}$/.test(schemaHash))throw Error('Invalid schema evidence');
  return {history,counts,totals,schemaHash};
}
