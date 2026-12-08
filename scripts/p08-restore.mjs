import {stat} from 'node:fs/promises';
import path from 'node:path';
import {requireApproval,pgEnv,verifyEmptyRestore,validateMockDatabase,child,pipePair,sha256,readManifest,query} from './p08-backup-common.mjs';
async function main(){
  requireApproval('RESTORE_DISPOSABLE');const pg=pgEnv(process.env.P08_RESTORE_DATABASE_URL,'restore');
  const archive=process.env.P08_RESTORE_ARCHIVE,identity=process.env.P08_AGE_IDENTITY_FILE;
  if(!archive||!identity||!path.isAbsolute(archive)||!path.isAbsolute(identity)||!archive.endsWith('.dump.age'))throw Error('Absolute archive and separate identity file required');
  const manifest=await readManifest(archive+'.json');if((await stat(archive)).size!==manifest.bytes||await sha256(archive)!==manifest.sha256)throw Error('Archive checksum mismatch');
  if(manifest.sourceDatabase!=='tindiovault_staging'&&!/^tindiovault_p08_fixture_[a-z0-9_]{1,32}$/.test(manifest.sourceDatabase))throw Error('Unexpected source database');
  await verifyEmptyRestore(pg);
  // Never restore into current staging. Restore into a precreated isolated empty DB only.
  const decrypt=child('age',['-d','-i',identity,archive],Object.fromEntries(Object.entries(pg.env).filter(([k])=>!k.startsWith('PG'))));
  const restore=child('pg_restore',['--dbname='+pg.db,'--exit-on-error','--single-transaction','--no-owner','--no-privileges','--no-password'],pg.env,['pipe','ignore','ignore']);
  await pipePair(decrypt,restore,'age','pg_restore');await validateMockDatabase(pg);
  const evidence=await query(pg,`SELECT json_build_object('users',(SELECT count(*) FROM "User"),'orders',(SELECT count(*) FROM "Order"),'payments',(SELECT count(*) FROM "PaymentTransaction"),'refunds',(SELECT count(*) FROM "RefundRequest"),'deliveries',(SELECT count(*) FROM "OrderDelivery"),'termsRevisions',(SELECT count(*) FROM "TermsRevision"),'termsAcceptances',(SELECT count(*) FROM "TermsAcceptance"),'supportTickets',(SELECT count(*) FROM "SupportTicket"),'auditLogs',(SELECT count(*) FROM "AuditLog"),'migrations',(SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL))::text`);
  console.log('P08_RESTORE_DB_VALID',evidence);
  console.log('P08_RESTORE_ISOLATED — do not connect application or replay queue; key verification and reconciliation still required');
}
main().catch(()=>{console.error('P08_RESTORE_FAILED — quarantine disposable target, never retry against a nonempty database');process.exitCode=1;});
