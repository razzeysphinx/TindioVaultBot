import { createHmac, randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { getEnv } from "../config/env.js";

// Atomic rolling window. All replicas use Redis time; no raw identity in Redis keys.
const LUA = `
local t = redis.call('TIME')
local now = tonumber(t[1])*1000 + math.floor(tonumber(t[2])/1000)
local win = tonumber(ARGV[1])
local cap = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-win)
if redis.call('ZCARD',KEYS[1]) >= cap then
  local oldest = redis.call('ZRANGE',KEYS[1],0,0,'WITHSCORES')
  return math.max(1,tonumber(oldest[2])+win-now)
end
redis.call('ZADD',KEYS[1],now,ARGV[3])
redis.call('PEXPIRE',KEYS[1],win+1000)
return 0`;
let connection: { url: string; redis: Redis; ready: Promise<void> } | undefined;
const local = new Map<string, { times: number[]; expires: number }>();
export function closeP08RateRedis() {
  connection?.redis.disconnect(); connection = undefined;
}
export async function consumeP08Redis(redis: Pick<Redis,"eval">, key: string, limit: number, windowMs: number): Promise<number> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000 || !Number.isInteger(windowMs) || windowMs < 1000 || windowMs > 3600000) throw new Error("Invalid rate policy");
  if (!/^tindiovault:rate:v1:[a-f0-9]{64}$/.test(key)) throw new Error("Invalid rate key");
  const result = await redis.eval(LUA,1,key,windowMs,limit,randomUUID());
  if (typeof result !== "number" || !Number.isSafeInteger(result) || result < 0 || result > windowMs) throw new Error("Invalid rate response");
  return result;
}
export function p08RateKey(identity: string, secret: string): string {
  return "tindiovault:rate:v1:" + createHmac("sha256",secret).update(identity).digest("hex");
}
async function getRedis(url: string): Promise<Redis> {
  if (connection && (connection.url !== url || connection.redis.status === "end")) closeP08RateRedis();
  if (!connection) {
    const redis = new Redis(url,{lazyConnect:true,connectTimeout:2000,commandTimeout:2000,enableOfflineQueue:false,enableReadyCheck:false,maxRetriesPerRequest:0,autoResendUnfulfilledCommands:false,retryStrategy:()=>null});
    redis.on("error",()=>{});
    connection = {url,redis,ready:redis.connect().then(()=>undefined)};
  }
  const current = connection;
  try { await current.ready; if(current.redis.status!=="ready") throw new Error("Unavailable"); return current.redis; }
  catch { current.redis.disconnect(); if(connection===current) connection=undefined; throw new Error("Shared rate limiter unavailable"); }
}
export async function consumeP08Rate(identity: string, limit: number, windowMs: number): Promise<number> {
  const env=getEnv(); const key=p08RateKey(identity,env.ADMIN_SESSION_SECRET);
  if (env.NODE_ENV === "production" || env.QUEUE_MODE === "bullmq") {
    try { return await consumeP08Redis(await getRedis(env.REDIS_URL),key,limit,windowMs); }
    catch { throw new Error("Shared rate limiter unavailable"); }
  }
  // Disposable development/inline test only. Bounded key cardinality, no production fallback.
  const now=Date.now();
  for(const [k,v] of local) if(v.expires<=now) local.delete(k);
  if(!local.has(key)&&local.size>=4096) throw new Error("Local rate limiter saturated");
  const times=(local.get(key)?.times??[]).filter(t=>t>now-windowMs);
  if(times.length>=limit) return Math.max(1,times[0]!+windowMs-now);
  times.push(now); local.set(key,{times,expires:now+windowMs}); return 0;
}
