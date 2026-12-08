import test from 'node:test';
import assert from 'node:assert/strict';
import {pgEnv,requireApproval} from '../../scripts/p08-backup-common.mjs';
test('reject public hosts, wrong source and live restore targets',()=>{
  for(const uri of ['postgresql://test:test@public.example:5432/tindiovault_staging','postgresql://test:test@postgres:5432/tindiovault','postgresql://test:test@postgres:5432/production'])assert.throws(()=>pgEnv(uri,'backup'));
  for(const uri of ['postgresql://test:test@postgres.railway.internal/tindiovault_p08_restore_ci','postgresql://test:test@127.0.0.1/tindiovault_staging','postgresql://test:test@127.0.0.1/tindiovault'])assert.throws(()=>pgEnv(uri,'restore'));
  const fixture=pgEnv('postgresql://test:test@127.0.0.1/tindiovault_p08_restore_ci?schema=public','restore');assert.equal(fixture.db,'tindiovault_p08_restore_ci');assert.equal(fixture.env.PGDATABASE,fixture.db);
});
test('requires explicit approval and all live flags explicitly false',()=>{
  const keys=['P08_OPERATION_APPROVAL','P08_PRIVATE_MOCK_ONLY','ENABLE_LIVE_PAYMENTS','ENABLE_LIVE_SUPPLIER_PURCHASES','ENABLE_TELEGRAM_LEDGER_READS'];const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try{for(const k of keys)delete process.env[k];assert.throws(()=>requireApproval('BACKUP'));Object.assign(process.env,{P08_OPERATION_APPROVAL:'BACKUP',P08_PRIVATE_MOCK_ONLY:'true',ENABLE_LIVE_PAYMENTS:'false',ENABLE_LIVE_SUPPLIER_PURCHASES:'false',ENABLE_TELEGRAM_LEDGER_READS:'false'});assert.doesNotThrow(()=>requireApproval('BACKUP'));process.env.ENABLE_LIVE_PAYMENTS='true';assert.throws(()=>requireApproval('BACKUP'));}finally{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});

import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,URL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const scripts=fileURLToPath(new URL('../../scripts/',import.meta.url));
async function fakeArchive(dir,ageHours=0){
  await mkdir(dir,{recursive:true});const bytes=Buffer.from('synthetic filesystem fixture — not encrypted production data');const name='tindiovault-test.dump.age';const hash=createHash('sha256').update(bytes).digest('hex');
  await writeFile(path.join(dir,name),bytes);await writeFile(path.join(dir,name+'.json'),JSON.stringify({format:'tindiovault-p08-age-pgdump-v1',sourceDatabase:'tindiovault_staging',createdAt:new Date(Date.now()-ageHours*3600000).toISOString(),bytes:bytes.length,sha256:hash}));return name;
}
function run(script,env){return spawnSync(process.execPath,[path.join(scripts,script)],{env:{...process.env,...env},encoding:'utf8',timeout:10000});}
test('freshness checker rejects stale or tampered archives',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'p08-fresh-'));try{const name=await fakeArchive(dir);const env={P08_BACKUP_DIR:dir,P08_BACKUP_MAX_AGE_HOURS:'8'};
    assert.equal(run('p08-backup-freshness.mjs',env).status,0);await writeFile(path.join(dir,name),'tamper');assert.notEqual(run('p08-backup-freshness.mjs',env).status,0);
    await fakeArchive(dir,9);assert.notEqual(run('p08-backup-freshness.mjs',env).status,0);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('mirror verifies integrity, is idempotent, rejects conflicting target',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'p08-mirror-'));try{const src=path.join(root,'src'),dst=path.join(root,'mirror'),name=await fakeArchive(src);const env={P08_BACKUP_DIR:src,P08_BACKUP_MIRROR_DIR:dst,P08_MIRROR_APPROVED:'true'};
    assert.equal(run('p08-mirror-backup.mjs',env).status,0);assert.equal(run('p08-mirror-backup.mjs',env).status,0);await writeFile(path.join(dst,name),'conflict');assert.notEqual(run('p08-mirror-backup.mjs',env).status,0);
    assert.notEqual(run('p08-mirror-backup.mjs',{...env,P08_BACKUP_MIRROR_DIR:src}).status,0);
  }finally{await rm(root,{recursive:true,force:true});}
});

import './p08-snapshot-guards.test.mjs';
