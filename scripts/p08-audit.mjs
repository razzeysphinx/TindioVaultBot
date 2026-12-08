// Whole-worktree inventory and heuristic audit; output paths/counts only. No source excerpts or secrets.
import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd();
const all=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const files=[...new Set(all)].sort();const report={files:files.length,text:0,binary:0,unreadable:[],areas:{},routes:[],review:[],manifest:[]};
for(const p of files){
  try{
    const abs=path.resolve(root,p);const rel=path.relative(root,abs);if(rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!lstatSync(abs).isFile())throw Error('not a regular file');
    const data=readFileSync(abs);const area=p.startsWith('apps/')||p.startsWith('packages/')?p.split('/').slice(0,2).join('/'):p.split('/')[0];report.areas[area]=(report.areas[area]??0)+1;
    report.manifest.push({path:p,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
    if(data.includes(0)){report.binary++;continue;}report.text++;const s=data.toString('utf8');
    const flags=[];
    if(/\b\d{6,14}:[A-Za-z0-9_-]{25,}\b|\bconn_[A-Za-z0-9+/=_-]{24,}|\bsk_[A-Za-z0-9_-]{20,}/.test(s))flags.push('credential-shaped text: distinguish fixture/placeholder from secret');
    if(/NEXT_PUBLIC_[A-Z_]*(?:TOKEN|SECRET|PASSWORD|DATABASE_URL|API_KEY|ENCRYPTION_KEY)/.test(s))flags.push('public secret variable reference');
    if(/x-forwarded-for|x-real-ip|x-forwarded-host/i.test(s))flags.push('forwarded header trust review');
    if(/\$queryRawUnsafe|\$executeRawUnsafe/.test(s))flags.push('raw SQL review');
    if(/(?:findMany|count)\(/.test(s)&&p.includes('/api/admin/'))flags.push('pagination/aggregate cost review');
    if(/apps\/web\/src\/app\/api\/.+\/route\.ts$/.test(p)){
      const handlers=[...s.matchAll(/export\s+async\s+function\s+(GET|POST|PATCH|PUT|DELETE|HEAD|OPTIONS)\b/g)].map(x=>x[1]);
      report.routes.push({path:p,handlers,adminGuard:/requireAdminSession\(/.test(s),miniappGuard:/requireMiniAppUser\(/.test(s),boundedBody:/readBounded(?:Json|Text)\(/.test(s),hostedGate:/TINDIOVAULT_HOSTED_TEST/.test(s)});
      if(p.includes('/api/admin/')&&!p.includes('/auth/login/')&&!p.includes('/auth/logout/')&&!/requireAdminSession\(/.test(s))flags.push('admin handler guard review');
      if(p.includes('/api/miniapp/')&&!p.includes('/dev-session/')&&!/requireMiniAppUser\(/.test(s))flags.push('miniapp handler guard review');
    }
    if(flags.length)report.review.push({path:p,flags});
  }catch{report.unreadable.push(p);}
}
console.log(JSON.stringify(report,null,2));if(report.unreadable.length)process.exitCode=1;
