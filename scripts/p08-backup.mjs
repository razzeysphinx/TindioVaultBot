import {mkdir,stat,writeFile,rename,rm,realpath} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {requireApproval,pgEnv,child,pipePair,sha256} from './p08-backup-common.mjs';
import {withSnapshot,captureEvidence} from './p08-snapshot-evidence.mjs';
async function main(){
  requireApproval('BACKUP');const pg=pgEnv(process.env.P08_BACKUP_DATABASE_URL,'backup');
  const recipient = process.env.P08_AGE_RECIPIENT ?? '';
  const classicRecipient = /^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/;
  const hybridRecipient = /^age1pq1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{1952}$/;

  if (
    !classicRecipient.test(recipient) &&
    !hybridRecipient.test(recipient)
  ) {
    throw Error('Valid native age recipient required');
  }
  const dir=process.env.P08_BACKUP_DIR;if(!dir||!path.isAbsolute(dir))throw Error('Private absolute backup directory required');
  // Owner must place it outside repository and outside publicly synchronized folders.
  const relative=path.relative(process.cwd(),dir);if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('Backup directory must be outside current repository');
  await mkdir(dir,{recursive:true,mode:0o700});
  const canonical=path.relative(await realpath(process.cwd()),await realpath(dir));if(!canonical||(!canonical.startsWith('..'+path.sep)&&canonical!=='..'&&!path.isAbsolute(canonical)))throw Error('Backup directory resolves inside repository');
  const name='tindiovault-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID();
  const tmp=path.join(dir,name+'.partial'),dest=path.join(dir,name+'.dump.age'),manifest=dest+'.json';
  try{
    const captured=await withSnapshot(pg,async({snapshot,identity,sql})=>{
    const hosted=pg.db==='tindiovault_staging';
    if(hosted&&(!/^\d+$/.test(process.env.P08_EXPECT_SOURCE_SYSTEM_ID??'')||identity.systemId!==process.env.P08_EXPECT_SOURCE_SYSTEM_ID))throw Error('Trusted source cluster identity required');
    const evidence=await captureEvidence(sql,{hosted});
    const dump=child('pg_dump',['--format=custom','--compress=6','--no-owner','--no-privileges','--no-password','--lock-wait-timeout=5000','--snapshot='+snapshot],{...pg.env,PGOPTIONS:'-c default_transaction_read_only=on'});
    const encrypt=child('age',['-r',recipient],Object.fromEntries(Object.entries(pg.env).filter(([k])=>!k.startsWith('PG'))),['pipe','pipe','ignore']);
    await pipePair(dump,encrypt,'pg_dump','age',stdout=>pipeline(stdout,createWriteStream(tmp,{flags:'wx',mode:0o600})));
    return {identity,evidence};
    });
    const bytes=(await stat(tmp)).size;if(bytes<1)throw Error('Empty backup');const hash=await sha256(tmp);
    const manifestTemp=manifest+'.partial';
    await writeFile(manifestTemp,JSON.stringify({format:'tindiovault-p08-age-pgdump-v1',sourceDatabase:pg.db,createdAt:captured.identity.capturedAt,sourceSystemId:captured.identity.systemId,sourceEvidence:captured.evidence,bytes,sha256:hash},null,2)+'\n',{flag:'wx',mode:0o600});
    await rename(tmp,dest);await rename(manifestTemp,manifest);
    console.log('P08_BACKUP_CREATED',JSON.stringify({filename:path.basename(dest),bytes,sha256:hash}));
  }catch{await rm(tmp,{force:true}).catch(()=>{});await rm(manifest+'.partial',{force:true}).catch(()=>{});throw Error('Encrypted backup failed; do not treat partial output as valid');}
}
main().catch(()=>{console.error('P08_BACKUP_FAILED');process.exitCode=1;});
