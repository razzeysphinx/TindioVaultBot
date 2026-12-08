// Run from the built repository on a trusted private maintenance host. No public detailed health route.
import {getEnv,pingSharedQuotaRedis,closeSharedQuotaRedis,readP08OperationalHealth} from '../packages/core/dist/index.js';
import {getPrisma,disconnectPrisma} from '../packages/db/dist/index.js';
try{
  const env=getEnv();if(process.env.P08_PRIVATE_MONITOR_APPROVED!=='true')throw Error('Explicit monitor approval required');
  await getPrisma().$queryRaw`SELECT 1`;if(env.QUEUE_MODE==='bullmq'||env.NODE_ENV==='production')await pingSharedQuotaRedis(env.REDIS_URL);
  const result=await readP08OperationalHealth(getPrisma());console.log('P08_HEALTH',JSON.stringify(result));if(!result.ok)process.exitCode=2;
}catch{console.error('P08_MONITOR_UNAVAILABLE');process.exitCode=1;}finally{closeSharedQuotaRedis();await disconnectPrisma();}
