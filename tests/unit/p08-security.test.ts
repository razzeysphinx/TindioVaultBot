import {describe,expect,it} from "vitest";
import {createPrismaClient,hashAdminPassword,seedDatabase,startEmbeddedPostgres} from "@tindiovault/db";
import {classifyP08Heartbeat,closeP08RateRedis,consumeP08Redis,parseEnv,hashP08Session,p08RateKey,verifyP08Password,publishTerms,resetEnvCache} from "@tindiovault/core";
import {validP08AdminOrigin} from "@/lib/p08-admin-origin";
import {enforceRateLimit} from "@/lib/server-auth";

describe("P08 security primitives",()=>{
  it("requires exact configured origin for mutations and ignores sibling origins",()=>{
    const base="https://private.example.test/admin";
    expect(validP08AdminOrigin("POST","https://private.example.test","same-origin",base)).toBe(true);
    for(const origin of [null,"null","https://evil.example.test","https://private.example.test.evil.test","http://private.example.test","https://private.example.test:444"]){
      expect(validP08AdminOrigin("PATCH",origin,null,base)).toBe(false);
    }
    expect(validP08AdminOrigin("POST","https://private.example.test","cross-site",base)).toBe(false);
    expect(validP08AdminOrigin("POST","https://private.example.test","same-site",base)).toBe(false);
    expect(validP08AdminOrigin("GET",null,null,base)).toBe(true);
    expect(validP08AdminOrigin("POST",null,null,base,true)).toBe(true); // explicitly isolated fixture only
  });
  it("rejects the disposable missing-origin switch in production",()=>{
    expect(()=>parseEnv({NODE_ENV:"production",P08_TEST_ALLOW_MISSING_ORIGIN:"true"})).toThrow(/P08_TEST_ALLOW_MISSING_ORIGIN/);
  });
  it("verifies existing scrypt hashes and rejects malformed/unknown hashes",async()=>{
    const hash=hashAdminPassword("fixture-only-password");
    expect(await verifyP08Password("fixture-only-password",hash)).toBe(true);
    expect(await verifyP08Password("wrong-password",hash)).toBe(false);
    expect(await verifyP08Password("fixture-only-password",undefined)).toBe(false);
    expect(await verifyP08Password("fixture-only-password","scrypt:a:b")).toBe(false);
  });
  it("hashes session and rate identifiers without storing raw values",()=>{
    expect(hashP08Session("fixture-bearer")).toMatch(/^[a-f0-9]{64}$/);
    expect(p08RateKey("admin@example.test","test-secret")).toMatch(/^tindiovault:rate:v1:[a-f0-9]{64}$/);
    expect(p08RateKey("admin@example.test","other-secret")).not.toEqual(p08RateKey("admin@example.test","test-secret"));
  });
  it("rejects invalid policy and Redis response instead of granting access",async()=>{
    const redis={eval:async()=>-1} as unknown as Parameters<typeof consumeP08Redis>[0];
    const key=p08RateKey("test","test");
    await expect(consumeP08Redis(redis,key,1,60_000)).rejects.toThrow();
    await expect(consumeP08Redis(redis,key,0,60_000)).rejects.toThrow();
    const outage={eval:async()=>{throw Error("offline")}} as unknown as Parameters<typeof consumeP08Redis>[0];
    await expect(consumeP08Redis(outage,key,1,60_000)).rejects.toThrow();
  });
  it("returns HTTP 503 when the required shared Redis limiter is unreachable",async()=>{
    const oldQueue=process.env.QUEUE_MODE,oldRedis=process.env.REDIS_URL;
    try{
      process.env.QUEUE_MODE="bullmq";
      process.env.REDIS_URL="redis://127.0.0.1:1";
      resetEnvCache();
      const response=await enforceRateLimit("p08:disposable:outage",1,60_000);
      expect(response?.status).toBe(503);
      expect(response?.headers.get("Retry-After")).toBe("5");
    }finally{
      closeP08RateRedis();
      if(oldQueue===undefined)delete process.env.QUEUE_MODE;else process.env.QUEUE_MODE=oldQueue;
      if(oldRedis===undefined)delete process.env.REDIS_URL;else process.env.REDIS_URL=oldRedis;
      resetEnvCache();
    }
  });
  it("detects missing, stale, skewed and healthy heartbeats",()=>{
    const now=200_000;
    expect(classifyP08Heartbeat(null,now)).toBe("missing");
    expect(classifyP08Heartbeat(new Date(now-120_001),now)).toBe("stale");
    expect(classifyP08Heartbeat(new Date(now+31_000),now)).toBe("clock_skew");
    expect(classifyP08Heartbeat(new Date(now-20_000),now)).toBe("healthy");
  });
  it("P04 terms publication advances the shared settings revision",async()=>{
    const pg=await startEmbeddedPostgres();
    const prisma=createPrismaClient(pg.databaseUrl);
    try{
      await pg.applyMigrations();
      const seed=await seedDatabase(prisma);
      const admin=await prisma.adminUser.findUniqueOrThrow({where:{email:seed.adminEmail}});
      const before=await prisma.businessSetting.findUniqueOrThrow({where:{id:"default"}});
      const current=await prisma.termsRevision.findUniqueOrThrow({where:{version:before.termsVersion}});
      await publishTerms(prisma,{adminId:admin.id,adminRole:"SUPER_ADMIN",expectedRevisionId:current.id,text:"Revised synthetic terms for P08 revision verification.",reason:"Verify the shared revision trigger in a disposable database."});
      const after=await prisma.businessSetting.findUniqueOrThrow({where:{id:"default"}});
      expect(after.revision).toBe(before.revision+1);
      expect((await prisma.businessSetting.updateMany({where:{id:"default",revision:before.revision},data:{brandName:"stale write"}})).count).toBe(0);
    }finally{await prisma.$disconnect();await pg.stop();}
  });
});
