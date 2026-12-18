import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
test("simultaneous requests for the same sport/date share one actual fetch and later refreshes are fresh",async()=>{
  let calls=0,release;
  const pending=new Promise(resolve=>{release=resolve});
  const cacheSource=html.slice(html.indexOf("const dailySearchFeeds=new Map()"),html.indexOf("// Keep counts small"));
  const source=html.slice(html.indexOf("const SPORT_FETCH_TIMEOUT_MS"),html.indexOf("let whatsOnLoadGeneration="));
  const context=vm.createContext({
    API_BASE:"https://example.test",AbortController, setTimeout:()=>1,clearTimeout(){},
    fetch:async(url)=>{calls++;await pending;return {ok:true,json:async()=>({status:"ok",games:[]})}},
  });
  // Load the real shared feed storage as well as the request wrapper.
  vm.runInContext(cacheSource+source,context);
  const first=context.fetchSportGamesForWhatsOn("nba","20261217");
  const duplicate=context.fetchSportGamesForWhatsOn("nba","20261217");
  const other=context.fetchSportGamesForWhatsOn("nba","20261218");
  await Promise.resolve();
  release();
  await Promise.all([first,duplicate,other]);
  assert.equal(calls,2);
  await context.fetchSportGamesForWhatsOn("nba","20261217",true);
  assert.equal(calls,2,"a fresh cache hit must not issue another request");
  await context.fetchSportGamesForWhatsOn("nba","20261217");
  assert.equal(calls,3,"an explicit refresh must bypass the fresh cache");
  vm.runInContext('getDailySearchFeed("20261217","nba").fetchedAt=Date.now()-61000',context);
  await context.fetchSportGamesForWhatsOn("nba","20261217",true);
  assert.equal(calls,4,"an expired cache hit must fetch again");
});

const moduleUrl=new URL("../src/logic/pendingRequests.js",import.meta.url);
test("server pool shares in-flight work by complete key and never retains failed or finished work",async()=>{
  const implementation=await import(moduleUrl).catch(error=>{
    if(error.code==="ERR_MODULE_NOT_FOUND")return {};
    throw error;
  });
  assert.equal(typeof implementation.createPendingRequestPool,"function");
  const pool=implementation.createPendingRequestPool();
  let calls=0,release;
  const wait=new Promise(resolve=>{release=resolve});
  const work=async()=>{calls++;await wait;return {games:[]}};
  const a=pool.run("nba|20261217|directv",work);
  const b=pool.run("nba|20261217|directv",work);
  const c=pool.run("nba|20261217|fios",work);
  release();
  await Promise.all([a,b,c]);
  assert.equal(calls,2);
  await pool.run("nba|20261217|directv",work);
  assert.equal(calls,3);
  await assert.rejects(pool.run("failure",async()=>{throw new Error("source unavailable")}),/source unavailable/);
  assert.equal(await pool.run("failure",async()=>42),42);
});

test("a hung upstream request does not block a fresh retry after the coalescing window",async()=>{
  const {createPendingRequestPool}=await import(moduleUrl);
  let now=0, release;
  const pool=createPendingRequestPool({maxAgeMs:10,now:()=>now});
  const stuck=pool.run("nba",()=>new Promise(resolve=>{release=resolve}));
  await Promise.resolve();
  now=11;
  const retry=pool.run("nba",()=>99);
  assert.notEqual(retry,stuck);
  assert.equal(await retry,99);
  release(1);
  await stuck;
  assert.equal(await pool.run("nba",()=>100),100);
});

test("general resolve route shares identical upstream work without mixing providers",async()=>{
  const {createPendingRequestPool}=await import(moduleUrl);
  const route=fs.readFileSync(new URL("../src/routes/resolve.js",import.meta.url),"utf8");
  const source=route.slice(route.indexOf('router.get("/", async (req, res)'),route.lastIndexOf("export default router"));
  let handler, calls=0, release;
  const wait=new Promise(resolve=>{release=resolve});
  const context=vm.createContext({
    router:{get(path,fn){assert.equal(path,"/");handler=fn}},
    SPORTS:{nba:{label:"NBA"}},normalizeDate:date=>date,
    pendingSchedules:createPendingRequestPool(),
    getBaseGames:async()=>{calls++;await wait;return [{id:"game"}]},
    resolveGame:(game,provider)=>({...game,provider}),
    addDirectvGuideData:async game=>game,console
  });
  vm.runInContext(source,context);
  const request=(provider)=>new Promise((resolve,reject)=>{
    handler({query:{sport:"nba",date:"20261217",provider}},{json:resolve,status(){return this}}).catch(reject);
  });
  const first=request("directv"), duplicate=request("directv"), other=request("fios");
  release();
  const [a,b,c]=await Promise.all([first,duplicate,other]);
  assert.equal(calls,2);
  assert.equal(a.count,1);
  assert.equal(a.games[0].provider,"directv");
  assert.equal(b.games[0].provider,"directv");
  assert.equal(c.games[0].provider,"fios");
  await request("directv");
  assert.equal(calls,3);
});
