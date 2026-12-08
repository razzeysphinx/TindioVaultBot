import {randomUUID} from "node:crypto";
import {expect,test,type BrowserContext} from "@playwright/test";
const origin="http://127.0.0.1:3100";
const headers={Origin:origin};
const owner={email:"admin@tindiovault.local",password:"ChangeMe!DevOnly123"}; // disposable test fixture
async function login(ctx:BrowserContext,email=owner.email,password=owner.password){
  const res=await ctx.request.post("/api/admin/auth/login",{headers,data:{email,password}});expect(res.ok()).toBe(true);return res;
}
test("P08 blocks cross-origin login and admin writes, preserves minimal public health",async({context})=>{
  expect((await context.request.post("/api/admin/auth/login",{headers:{Origin:"https://foreign.example.test"},data:owner})).status()).toBe(403);
  await login(context);
  const before=await context.request.get("/api/admin/settings");expect(before.ok()).toBe(true);const settings=(await before.json()).settings;
  expect((await context.request.patch("/api/admin/settings",{headers:{Origin:"https://foreign.example.test"},data:{brandName:"Forbidden change",expectedRevision:settings.revision}})).status()).toBe(403);
  expect((await context.request.post("/api/admin/auth/logout",{headers:{Origin:"https://foreign.example.test"}})).status()).toBe(403);
  expect((await context.request.get("/api/admin/auth/me")).ok()).toBe(true);
  const publicHealth=await context.request.get("/api/health");expect(publicHealth.ok()).toBe(true);expect(Object.keys(await publicHealth.json()).sort()).toEqual(["ok","service","timestamp"].sort());
  expect((await context.request.get("/api/admin/health")).ok()).toBe(true);
});
test("P08 logout revokes a copied cookie and does not expose operational health",async({context,browser})=>{
  await login(context);const cookie=(await context.cookies()).find(c=>c.name==="tv_admin_session");expect(cookie?.httpOnly).toBe(true);expect(cookie?.sameSite).toBe("Strict");
  const replay=await browser.newContext({baseURL:origin});
  try{await replay.addCookies([cookie!]);expect((await replay.request.get("/api/admin/auth/me")).ok()).toBe(true);
    expect((await context.request.post("/api/admin/auth/logout",{headers})).ok()).toBe(true);
    expect((await replay.request.get("/api/admin/auth/me")).status()).toBe(401);expect((await replay.request.get("/api/admin/health")).status()).toBe(401);
  }finally{await replay.close();}
});
test("P08 admin disable/reactivate permanently revokes old session",async({context,browser})=>{
  await login(context);const email=`p08-${randomUUID()}@example.test`;const password="Disposable-Test-Only-2026";
  const created=await context.request.post("/api/admin/users",{headers,data:{email,password,name:"P08 fixture",role:"ANALYST"}});expect(created.ok()).toBe(true);const id=(await created.json()).user.id;
  const operator=await browser.newContext({baseURL:origin});
  try{await login(operator,email,password);expect((await operator.request.get("/api/admin/auth/me")).ok()).toBe(true);
    expect((await context.request.patch("/api/admin/users",{headers,data:{userId:id,isActive:false}})).ok()).toBe(true);
    expect((await operator.request.get("/api/admin/auth/me")).status()).toBe(401);
    expect((await context.request.patch("/api/admin/users",{headers,data:{userId:id,isActive:true}})).ok()).toBe(true);
    expect((await operator.request.get("/api/admin/auth/me")).status()).toBe(401);
    await login(operator,email,password);expect((await operator.request.get("/api/admin/auth/me")).ok()).toBe(true);
    expect((await context.request.patch("/api/admin/users",{headers,data:{userId:id,role:"SUPPORT_AGENT"}})).ok()).toBe(true);
    expect((await operator.request.get("/api/admin/health")).status()).toBe(401);
    await login(operator,email,password);expect((await operator.request.get("/api/admin/health")).status()).toBe(403);
  }finally{await context.request.patch("/api/admin/users",{headers,data:{userId:id,isActive:false}});await operator.close();}
});
test("P08 settings revision rejects stale and missing writes",async({context})=>{
  await login(context);const read=await context.request.get("/api/admin/settings");expect(read.ok()).toBe(true);const before=(await read.json()).settings;
  const payload={expectedRevision:before.revision,brandName:before.brandName};
  const results=await Promise.all([context.request.patch("/api/admin/settings",{headers,data:payload}),context.request.patch("/api/admin/settings",{headers,data:payload})]);
  expect(results.map(r=>r.status()).sort()).toEqual([200,409]);
  const after=(await (await context.request.get("/api/admin/settings")).json()).settings;expect(after.revision).toBe(before.revision+1);
  expect((await context.request.patch("/api/admin/settings",{headers,data:{brandName:before.brandName}})).status()).toBe(428);
  expect(after.livePaymentsEnabled).toBe(false);expect(after.liveSupplierPurchasesEnabled).toBe(false);
});
