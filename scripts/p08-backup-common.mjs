// Owner-operated, isolated mock staging backup/restore utilities. Never use a public DB proxy.
import {execFileSync,spawn} from 'node:child_process';
import {URL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
export function requireApproval(mode){
  if(process.env.P08_OPERATION_APPROVAL!==mode||process.env.P08_PRIVATE_MOCK_ONLY!=='true')throw Error('Explicit private mock approval required');
  for(const k of ['ENABLE_LIVE_PAYMENTS','ENABLE_LIVE_SUPPLIER_PURCHASES','ENABLE_TELEGRAM_LEDGER_READS'])if(process.env[k]!=='false')throw Error('All live gates must explicitly be false');
}
export function pgEnv(raw,kind){
  if(!raw||!['backup','restore'].includes(kind))throw Error('Missing/invalid dedicated database URL');const u=new URL(raw);
  if((u.search&&u.search!=='?schema=public')||u.href.endsWith('?'))throw Error('Unexpected database URL options');
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||!u.username||!u.password||u.hash)throw Error('Invalid dedicated database URL');
  const host=u.hostname.replace(/^\[|\]$/g,'');const db=decodeURIComponent(u.pathname.slice(1));
  const local=['127.0.0.1','::1','localhost','postgres','postgres-restore'].includes(host);
  if(kind==='backup'){
    if(!local&&!/^[a-z0-9-]+\.railway\.internal$/i.test(host))throw Error('Backup source must be private');
    if(db!=='tindiovault_staging'&&!/^tindiovault_p08_fixture_[a-z0-9_]{1,32}$/.test(db))throw Error('Source DB must be private mock staging or fixture');
  }else if(!local||!/^tindiovault_p08_restore_[a-z0-9_]{1,32}$/.test(db))throw Error('Restore only to isolated disposable local DB');
  const port=u.port||'5432';if(!/^\d+$/.test(port)||Number(port)>65535||Number(port)<1)throw Error('Invalid database port');
  // Never pass URL/password as command arguments. Remove inherited PG settings.
  const env=baseToolEnv();
  // Isolated Docker/Railway private networks only. Local trusted host owner only.
  Object.assign(env,{PGHOST:host,PGPORT:port,PGDATABASE:db,PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:'prefer',PGCONNECT_TIMEOUT:'5',PGAPPNAME:'tindiovault-p08-operator'});
  return {env,db,host,port,canonicalUrl:u.toString()};
}
export function wait(child,label){return new Promise((resolve,reject)=>{child.once('error',()=>reject(Error(label+' launch failed')));child.once('exit',(code,signal)=>code===0&&!signal?resolve():reject(Error(label+' failed')));});}
export function baseToolEnv(){
  const names=new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','LANG','LC_ALL','DOCKER_CONFIG']);
  return Object.fromEntries(Object.entries(process.env).filter(([k])=>names.has(k.toUpperCase())));
}
export function child(command,args,env,stdio=['ignore','pipe','ignore']){
  if(process.env.P08_PG_CLIENT_MODE==='docker-windows'&&['psql','pg_dump','pg_restore'].includes(command)){
    if(process.platform!=='win32'||env.PGHOST!=='127.0.0.1'||!['15432','15433'].includes(env.PGPORT))throw Error('Windows Docker requires approved loopback ports');
    if(env.PGPORT==='15432'&&env.PGDATABASE!=='tindiovault_staging'||env.PGPORT==='15433'&&!/^tindiovault_p08_restore_/.test(env.PGDATABASE))throw Error('Windows Docker target mismatch');
    const image=process.env.P08_PG_DOCKER_IMAGE??'';
    if(!/^postgres@sha256:[a-f0-9]{64}$/.test(image))throw Error('Pinned local official PostgreSQL image required');
    const forwarded=['PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSSLMODE','PGCONNECT_TIMEOUT','PGAPPNAME','PGOPTIONS'].filter(k=>env[k]!==undefined);
    const containerName='tindiovault-p08-cli-'+randomUUID();
    const proc=spawn('docker',['run','--rm','--init','-i','--pull','never','--network','bridge','--name',containerName,'--entrypoint',command,...forwarded.flatMap(k=>['-e',k]),image,...args],{env:{...env,PGHOST:'host.docker.internal'},stdio,windowsHide:true,shell:false});
    let exited=false;
    proc.once('exit',()=>{exited=true;});
    const origKill=proc.kill.bind(proc);
    proc.kill=(signal)=>{
      if(!exited){
        try{execFileSync('docker',['rm','-f',containerName],{env:baseToolEnv(),stdio:'ignore',windowsHide:true,timeout:5000});}catch{}
      }
      return origKill(signal);
    };
    return proc;
  }
  if(process.env.P08_PG_CLIENT_MODE&&!['native','docker-windows'].includes(process.env.P08_PG_CLIENT_MODE))throw Error('Unknown PG client mode');
  return spawn(command,args,{env,stdio,windowsHide:true,shell:false});
}
export async function query(pg,sql){
  const proc=child('psql',['-X','-w','-A','-t','-v','ON_ERROR_STOP=1','-c',sql],{...pg.env,PGOPTIONS:'-c statement_timeout=10000 -c lock_timeout=3000 -c default_transaction_read_only=on'});
  const done=wait(proc,'psql');done.catch(()=>{});const chunks=[];let n=0;
  try{for await(const b of proc.stdout){n+=b.length;if(n>64*1024)throw Error('Unexpected query output');chunks.push(b);}await done;return Buffer.concat(chunks).toString('utf8').trim();}
  catch{proc.kill();await done.catch(()=>{});throw Error('Database identity/verification failed');}
}
export async function validateMockDatabase(pg){
  if(await query(pg,'SELECT current_database()')!==pg.db)throw Error('Unexpected database identity');
  const result=await query(pg,`SELECT CASE WHEN EXISTS(SELECT 1 FROM "BusinessSetting" WHERE "id"='default') AND NOT EXISTS(SELECT 1 FROM "BusinessSetting" WHERE "livePaymentsEnabled" OR "liveSupplierPurchasesEnabled") AND NOT EXISTS(SELECT 1 FROM "Product" WHERE "supplierSource" <> 'mock') AND NOT EXISTS(SELECT 1 FROM "PaymentTransaction" WHERE "telegramPaymentChargeId" NOT LIKE 'DEV-SIM-%') THEN 'MOCK_OK' ELSE 'BLOCKED' END`);
  if(result!=='MOCK_OK')throw Error('Refusing non-mock database');
}
export async function verifyEmptyRestore(pg){
  if(await query(pg,'SELECT current_database()')!==pg.db)throw Error('Unexpected restore identity');
  // No application objects or other client sessions. Do not auto-create/drop anything.
  const out=await query(pg,`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND c.relkind IN ('r','p','v','m','S','f')) AND NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() ) THEN 'EMPTY' ELSE 'BLOCKED' END`);
  if(out!=='EMPTY')throw Error('Restore target must be empty and offline');
}
export async function sha256(file){const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');}
export async function readManifest(file){if((await stat(file)).size>16384)throw Error('Manifest too large');const j=JSON.parse(await readFile(file,'utf8'));if(j.format!=='tindiovault-p08-age-pgdump-v1'||!/^([a-f0-9]{64})$/.test(j.sha256)||!Number.isSafeInteger(j.bytes)||j.bytes<1||typeof j.createdAt!=='string'||typeof j.sourceDatabase!=='string')throw Error('Invalid backup manifest');return j;}
export async function pipePair(first,second,firstName,secondName,tail){
  const a=wait(first,firstName),b=wait(second,secondName);
  // Attach handlers immediately; avoid an unhandled rejection if one process fails early.
  const tasks=[a,b,pipeline(first.stdout,second.stdin)];if(tail)tasks.push(tail(second.stdout));
  let timer;
  try{await Promise.race([Promise.all(tasks),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Pipeline deadline exceeded')),20*60_000);})]);}
  catch{first.kill();second.kill();await Promise.allSettled(tasks);throw Error('Backup/restore pipeline failed');}finally{clearTimeout(timer);}
}
