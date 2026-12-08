import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,URL} from 'node:url';
import {baseToolEnv,child,pgEnv,pipePair} from '../../scripts/p08-backup-common.mjs';
import {captureEvidence} from '../../scripts/p08-snapshot-evidence.mjs';
const base='postgresql://test:test@127.0.0.1:15432/tindiovault_staging';
const scripts=fileURLToPath(new URL('../../scripts/',import.meta.url));
const migrations=['0001_init','0002_stock_lara_phase2','0003_checkout_safety','0004_financial_reconciliation','0005_versioned_terms','0006_admin_reliability'];
const tables=['User','AdminUser','Category','Product','CartItem','Order','OrderItem','OrderDelivery','PaymentTransaction','RefundRequest','SupplierOrderAttempt','SupplierSyncLog','SupplierSyncCursor','FulfillmentOutbox','DeliveryNotification','DuplicatePaymentReview','WorkerHeartbeat','SupportTicket','TicketMessage','BusinessSetting','AuditLog','BusinessReport','CheckoutRequestAlias','TermsRevision','TermsAcceptance','_prisma_migrations'];
function mockEvidenceSql({migrationCount=5,unresolved='0',mockOk='MOCK_OK',schemaHash='a'.repeat(64)}={}){
  const list=migrations.slice(0,migrationCount).map((name,i)=>({name,checksum:String(i+1).repeat(64)}));
  const names=migrationCount===6?[...tables,'AdminSession']:tables;
  const counts=Object.fromEntries(names.map(n=>[n,'0']));
  const totals={orderXtr:'0',paymentXtr:'0',verifiedXtr:'0',refundXtr:'0',duplicateXtr:'0',realizedRevenue:'0',realizedCost:'0',realizedRefund:'0'};
  let step=0;
  return async ()=>{
    step+=1;
    if(step===1)return JSON.stringify(list);
    if(step===2)return unresolved;
    if(step===3)return mockOk;
    if(step===4)return JSON.stringify(counts);
    if(step===5)return JSON.stringify(totals);
    if(step===6)return schemaHash;
    throw Error('Unexpected extra SQL query');
  };
}
test('reject query overrides, ambiguous schema, and unknown operation',()=>{
  for(const q of ['?host=example.com','?options=-cfoo','?schema=other','?schema=public&schema=public','?sslmode=disable','?'])assert.throws(()=>pgEnv(base+q,'backup'));
  assert.throws(()=>pgEnv(base,'unknown'));
  assert.equal(pgEnv(base+'?schema=public','backup').db,'tindiovault_staging');
});
test('child environment excludes unrelated credentials',()=>{
  process.env.UNRELATED_SECRET='fixture-secret';try{assert.equal(pgEnv(base,'backup').env.UNRELATED_SECRET,undefined)}finally{delete process.env.UNRELATED_SECRET}
});
test('evidence rejects invalid history before reading business data',async()=>{
  let calls=0;await assert.rejects(captureEvidence(async()=>{calls++;return '[]'},{hosted:true}));assert.equal(calls,1);
});
test('captureEvidence enforces P07/P08 migration counts and mock invariants',async()=>{
  const p07=await captureEvidence(mockEvidenceSql({migrationCount:5}),{hosted:true});
  assert.equal(p07.history.length,5);
  assert.equal(Object.hasOwn(p07.counts,'AdminSession'),false);
  const p08=await captureEvidence(mockEvidenceSql({migrationCount:6}),{hosted:false});
  assert.equal(p08.history.length,6);
  assert.equal(p08.counts.AdminSession,'0');
  await assert.rejects(captureEvidence(mockEvidenceSql({migrationCount:6}),{hosted:true}));
  await assert.rejects(captureEvidence(mockEvidenceSql({migrationCount:5,mockOk:'BLOCKED'}),{hosted:false}));
  await assert.rejects(captureEvidence(mockEvidenceSql({migrationCount:5,unresolved:'1'}),{hosted:false}));
  await assert.rejects(captureEvidence(mockEvidenceSql({migrationCount:5,schemaHash:'not-sha256'}),{hosted:false}));
});
test('windows docker client mode enforces port, target, image digest, and mode checks',()=>{
  const oldMode=process.env.P08_PG_CLIENT_MODE,oldImage=process.env.P08_PG_DOCKER_IMAGE;
  try{
    process.env.P08_PG_CLIENT_MODE='bogus';
    assert.throws(()=>child('psql',['-V'],pgEnv(base+'?schema=public','backup').env));
    process.env.P08_PG_CLIENT_MODE='docker-windows';
    process.env.P08_PG_DOCKER_IMAGE='postgres@sha256:'+'a'.repeat(64);
    for(const bad of [
      {PGHOST:'localhost',PGPORT:'15433',PGDATABASE:'tindiovault_p08_restore_win'},
      {PGHOST:'127.0.0.1',PGPORT:'5432',PGDATABASE:'tindiovault_staging'},
      {PGHOST:'127.0.0.1',PGPORT:'15432',PGDATABASE:'tindiovault_p08_fixture_a'},
      {PGHOST:'127.0.0.1',PGPORT:'15433',PGDATABASE:'tindiovault_staging'},
    ])assert.throws(()=>child('psql',['-V'],{...baseToolEnv(),...bad}));
    process.env.P08_PG_DOCKER_IMAGE='postgres:16';
    assert.throws(()=>child('psql',['-V'],{...baseToolEnv(),PGHOST:'127.0.0.1',PGPORT:'15433',PGDATABASE:'tindiovault_p08_restore_win'}));
  }finally{
    if(oldMode===undefined)delete process.env.P08_PG_CLIENT_MODE;else process.env.P08_PG_CLIENT_MODE=oldMode;
    if(oldImage===undefined)delete process.env.P08_PG_DOCKER_IMAGE;else process.env.P08_PG_DOCKER_IMAGE=oldImage;
  }
});
test('pipePair aborts and terminates sleeping sibling when partner exits non-zero',async()=>{
  const first=child(process.execPath,['-e','process.exit(1)'],process.env,['ignore','pipe','ignore']);
  const second=child(process.execPath,['-e','setTimeout(()=>{}, 30000)'],process.env,['pipe','ignore','ignore']);
  await assert.rejects(()=>pipePair(first,second,'producer','consumer'),/Backup\/restore pipeline failed/);
  assert.ok(second.exitCode!==null||second.signalCode!==null);
});
test('failed backup leaves zero accepted manifests or partial artifacts',async()=>{
  const backupDir=await mkdtemp(path.join(tmpdir(),'p08-fail-backup-'));
  try{
    const env={
      ...process.env,
      P08_OPERATION_APPROVAL:'BACKUP',
      P08_PRIVATE_MOCK_ONLY:'true',
      ENABLE_LIVE_PAYMENTS:'false',
      ENABLE_LIVE_SUPPLIER_PURCHASES:'false',
      ENABLE_TELEGRAM_LEDGER_READS:'false',
      P08_BACKUP_DATABASE_URL:'postgresql://test:test@127.0.0.1:59999/tindiovault_p08_fixture_ci?schema=public',
      P08_AGE_RECIPIENT:'age1'+'q'.repeat(59),
      P08_BACKUP_DIR:backupDir,
    };
    const res=spawnSync(process.execPath,[path.join(scripts,'p08-backup.mjs')],{env,encoding:'utf8',timeout:15000});
    assert.notEqual(res.status,0);
    assert.deepEqual(await readdir(backupDir),[]);
    const fresh=spawnSync(process.execPath,[path.join(scripts,'p08-backup-freshness.mjs')],{env:{...env,P08_BACKUP_MAX_AGE_HOURS:'8'},encoding:'utf8',timeout:10000});
    assert.notEqual(fresh.status,0);
  }finally{await rm(backupDir,{recursive:true,force:true});}
});
test('restore rejects missing sourceEvidence, non-numeric sourceSystemId, and disallowed sourceDatabase pre-DB',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'p08-restore-guard-'));
  try{
    await mkdir(root,{recursive:true});
    const archive=path.join(root,'fixture.dump.age');
    const identity=path.join(root,'id.txt');
    const bytes=Buffer.from('synthetic ciphertext fixture');
    const hash=createHash('sha256').update(bytes).digest('hex');
    await writeFile(archive,bytes);
    await writeFile(identity,'AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ\n');
    const baseManifest={format:'tindiovault-p08-age-pgdump-v1',sourceDatabase:'tindiovault_p08_fixture_ci',createdAt:new Date().toISOString(),sourceSystemId:'1234567890123456789',sourceEvidence:{history:[],counts:{},totals:{},schemaHash:'a'.repeat(64)},bytes:bytes.length,sha256:hash};
    for(const mutated of [
      (()=>{const m={...baseManifest};delete m.sourceEvidence;return m;})(),
      {...baseManifest,sourceSystemId:'bad-system-id'},
      {...baseManifest,sourceDatabase:'production'},
    ]){
      await writeFile(archive+'.json',JSON.stringify(mutated));
      const res=spawnSync(process.execPath,[path.join(scripts,'p08-restore.mjs')],{
        env:{
          ...process.env,
          P08_OPERATION_APPROVAL:'RESTORE_DISPOSABLE',
          P08_PRIVATE_MOCK_ONLY:'true',
          ENABLE_LIVE_PAYMENTS:'false',
          ENABLE_LIVE_SUPPLIER_PURCHASES:'false',
          ENABLE_TELEGRAM_LEDGER_READS:'false',
          P08_RESTORE_DATABASE_URL:'postgresql://test:test@127.0.0.1:59999/tindiovault_p08_restore_guard?schema=public',
          P08_RESTORE_ARCHIVE:archive,
          P08_AGE_IDENTITY_FILE:identity,
        },
        encoding:'utf8',
        timeout:10000,
      });
      assert.notEqual(res.status,0);
      assert.equal((res.stdout||'').includes('P08_SNAPSHOT_EVIDENCE_MATCH'),false);
    }
  }finally{await rm(root,{recursive:true,force:true});}
});
