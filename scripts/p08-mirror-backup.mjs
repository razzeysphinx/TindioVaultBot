// Optional owner-controlled independently mounted storage. No deletion; never send plaintext.
import {mkdir,readdir,copyFile,stat,realpath,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readManifest,sha256} from './p08-backup-common.mjs';
let partialArchive,partialManifest;
try{
  const src=process.env.P08_BACKUP_DIR,dst=process.env.P08_BACKUP_MIRROR_DIR;
  if(process.env.P08_MIRROR_APPROVED!=='true'||!src||!dst||!path.isAbsolute(src)||!path.isAbsolute(dst))throw Error('Mirror approval and independent absolute directories required');
  await mkdir(dst,{recursive:true,mode:0o700});const a=await realpath(src),b=await realpath(dst),root=await realpath(process.cwd());
  function inside(parent,child){const r=path.relative(parent,child);return !r||(!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r));}
  if(inside(a,b)||inside(b,a)||inside(root,b))throw Error('Mirror directory must be independent and outside repo');
  const names=(await readdir(a)).filter(f=>f.endsWith('.dump.age.json')).sort().reverse();if(!names.length)throw Error('No complete backup');
  const name=names[0],archiveName=name.slice(0,-5),manifestPath=path.join(a,name),archivePath=path.join(a,archiveName);const m=await readManifest(manifestPath);
  if((await stat(archivePath)).size!==m.bytes||await sha256(archivePath)!==m.sha256)throw Error('Source integrity failed');
  const target=path.join(b,archiveName),targetManifest=path.join(b,name);
  // Idempotent copy only if both already match. Never overwrite a different backup.
  const existing=await stat(target).catch(()=>null);const existingManifest=await stat(targetManifest).catch(()=>null);
  if(existing||existingManifest){if(!existing||!existingManifest||await sha256(targetManifest)!==await sha256(manifestPath)||existing.size!==m.bytes||await sha256(target)!==m.sha256)throw Error('Conflicting mirror files');}
  else{
    partialArchive=target+'.'+randomUUID()+'.partial';partialManifest=targetManifest+'.'+randomUUID()+'.partial';
    await copyFile(archivePath,partialArchive,constants.COPYFILE_EXCL);await copyFile(manifestPath,partialManifest,constants.COPYFILE_EXCL);
    if((await stat(partialArchive)).size!==m.bytes||await sha256(partialArchive)!==m.sha256)throw Error('Mirror verification failed');
    // Dedicated single-writer mirror service required. Do not run parallel jobs targeting the same directory.
    await copyFile(partialArchive,target,constants.COPYFILE_EXCL);
    if((await stat(target)).size!==m.bytes||await sha256(target)!==m.sha256)throw Error('Mirror final integrity failed');
    await copyFile(partialManifest,targetManifest,constants.COPYFILE_EXCL);
  }
  console.log('P08_BACKUP_MIRROR_VERIFIED');
}catch{console.error('P08_BACKUP_MIRROR_FAILED');process.exitCode=1;}finally{if(partialArchive)await rm(partialArchive,{force:true}).catch(()=>{});if(partialManifest)await rm(partialManifest,{force:true}).catch(()=>{});}
