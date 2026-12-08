// Scheduled separately from backup job. Verify latest complete ciphertext and manifest, not filename alone.
import {readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {readManifest,sha256} from './p08-backup-common.mjs';
try{
  const dir=process.env.P08_BACKUP_DIR;if(!dir||!path.isAbsolute(dir))throw Error('Private backup directory required');
  const maxAge=Number(process.env.P08_BACKUP_MAX_AGE_HOURS??'8');if(!Number.isFinite(maxAge)||maxAge<=0||maxAge>168)throw Error('Invalid age threshold');
  const files=(await readdir(dir)).filter(f=>f.endsWith('.dump.age.json')).sort().reverse();
  if(!files.length)throw Error('No complete backup');
  const manifestPath=path.join(dir,files[0]);const manifest=await readManifest(manifestPath);const archive=manifestPath.slice(0,-5);
  const age=Date.now()-Date.parse(manifest.createdAt);if(!Number.isFinite(age)||age<0||age>maxAge*3600_000)throw Error('Backup stale');
  if((await stat(archive)).size!==manifest.bytes||await sha256(archive)!==manifest.sha256)throw Error('Backup integrity failed');
  console.log('P08_BACKUP_FRESH',JSON.stringify({ageHours:Math.round(age/360_000)/10,bytes:manifest.bytes}));
}catch{console.error('P08_BACKUP_MISSING_STALE_OR_INVALID');process.exitCode=1;}
