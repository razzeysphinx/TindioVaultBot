// Key verification only, after isolated pg_restore. Never print decrypted content or raw errors.
import {createPrismaClient,decryptDeliveryData} from '../packages/db/dist/index.js';
import {requireApproval,pgEnv,validateMockDatabase} from './p08-backup-common.mjs';
let prisma;
try{
  requireApproval('RESTORE_DISPOSABLE');const pg=pgEnv(process.env.P08_RESTORE_DATABASE_URL,'restore');await validateMockDatabase(pg);
  const key=process.env.DELIVERY_ENCRYPTION_KEY;if(!/^[a-f0-9]{64}$/i.test(key??''))throw Error('Original recovery key required');
  prisma=createPrismaClient(process.env.P08_RESTORE_DATABASE_URL);
  const db=await prisma.$queryRaw`SELECT current_database() AS db`;if(db[0]?.db!==pg.db)throw Error('Database mismatch');
  let verified=0,lastId;
  for(;;){const rows=await prisma.orderDelivery.findMany({take:100,orderBy:{id:'asc'},...(lastId?{cursor:{id:lastId},skip:1}:{}),select:{id:true,encryptedPayload:true,encryptionIv:true,encryptionAuthTag:true,keyVersion:true}});if(!rows.length)break;
    for(const row of rows){if(row.keyVersion!==1)throw Error('Unknown key version; recovery keyring not implemented');decryptDeliveryData(row,key);verified++;}
    lastId=rows.at(-1).id;
  }
  if(verified===0){console.error('P08_KEY_RECOVERY_NOT_PROVEN — no encrypted delivery fixtures');process.exitCode=2;}else console.log('P08_DELIVERY_KEY_VERIFIED',JSON.stringify({records:verified}));
}catch{console.error('P08_RESTORE_KEY_CHECK_FAILED');process.exitCode=1;}finally{await prisma?.$disconnect();}
