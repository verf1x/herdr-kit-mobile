import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";

async function open(t,protocol=1) {
  const browser=await chromium.launch({channel:"chromium"});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:"block",locale:"en-US",viewport:{width:400,height:720}});
  page.setDefaultTimeout(4000);
  page.on("pageerror",error=>console.error(error));
  await page.route("https://shop.example/**",route=>{
    const path=new URL(route.request().url()).pathname;
    return route.fulfill({path:resolve("dist/site",path.slice(1)||"index.html")});
  });
  const state={id:"shop",title:"Shop",open:1,agent:"example",cwd:"/shop",status:"working"};
  const items=Array.from({length:100},(_,id)=>({id:"m"+id,kind:"user",text:"message "+id}));
  const log={connections:0,probes:0};
  await page.routeWebSocket("**/socket",ws=>{
    log.connections++;
    log.close=()=>ws.close();
    const reply=m=>ws.send(JSON.stringify([m]));
    ws.onMessage(raw=>{
      if (raw==="key") return reply({id:0,protocol,ok:true,data:[state]});
      const m=JSON.parse(raw);
      if (m.op==="sync") {
        (log.after??=[]).push(m.after);
        log.event=(seq,title)=>reply({ev:"chats",seq,data:{one:{...state,title}}});
        reply({id:m.id,ok:true,part:true,data:log.replay||{position:3,snapshot:[{...state}],events:[]}});
      }
      if (m.op==="sync.ack") {
        (log.positions??=[]).push(m.position);
      }
      if (m.op==="upload.part") {
        (log.offsets??=[]).push(m.offset);
        log.token=m.token;
        if (m.offset) reply({id:m.id,ok:true,part:true,data:m.size});
      }
      if (m.op==="upload.status") {
        log.resumed=m.token;
        reply({id:m.id,ok:true,part:true,data:1048576});
      }
      if (m.op==="upload.send") {
        log.sent=m.token;
        reply({id:m.id,ok:true,part:true,status:"accepted"});
      }
      if (m.op==="chat.send") {
        (log.commands??=[]).push(m.command);
        log.confirm=()=>reply({id:m.id,part:true,ok:true,status:"accepted"});
      }
      if (m.op==="command.status") {
        log.checked=m.command;
        reply({id:m.id,ok:true,part:true,data:log.result});
      }
      if (m.op==="chat.open") {
        log.refresh=()=>reply({ev:"chat:shop",data:{snapshot:{items,state}}});
        if (!log.hold) log.refresh();
      }
      if (m.op==="ping") {
        log.probes++;
        // Older gateways reject an unknown operation and echo the request ID.
        if (!log.stall) reply({id:m.id,ok:false});
      }
    });
  });
  await page.addInitScript(()=>localStorage.setItem("key","key"));
  await page.goto("https://shop.example/");
  await page.locator(".thread").click();
  await page.getByText("message 99").waitFor();
  return {page,log};
}

test("a live gateway answers the wake probe without opening a second socket",async t=>{
  const {page,log}=await open(t);
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(log.probes,1);
  assert.equal(log.connections,1);
});

test("network switch with a silent socket preserves the visible thread until fresh data arrives",async t=>{
  const {page,log}=await open(t);
  await page.locator("textarea").fill("draft");
  await page.locator("main").evaluate(el=>el.scrollTop=1800);
  await page.mouse.move(160,280);
  await page.waitForTimeout(200);
  const position=()=>page.locator("main").evaluate(el=>el.scrollTop);
  const before=await position();
  assert.ok(before>0);
  log.stall=log.hold=true;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(1200);
  assert.equal(log.connections,2);
  assert.match(await page.locator("#status").innerText(),/out of date/);
  const check=async()=>{
    assert.match(await page.locator("article").innerText(),/message/);
    assert.equal(await position(),before);
    assert.equal(await page.locator("textarea").inputValue(),"draft");
  };
  await check();
  assert.ok(await page.locator("#compose .primary").isDisabled());
  log.refresh();
  await page.waitForFunction(()=>document.querySelector("#status").textContent.includes("Working"));
  await page.waitForTimeout(150);
  await check();
});

test("returning from sleep bypasses backoff after a reported disconnect",async t=>{
  const {page,log}=await open(t);
  await page.locator("textarea").fill("draft");
  await log.close();
  await page.getByText("Messages may be out of date").waitFor();
  await page.locator("textarea").fill("edited offline");
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  await page.waitForFunction(()=>document.querySelector("#status").textContent.includes("Working"),null,{timeout:1500});
  assert.equal(log.connections,2);
  assert.equal(await page.locator("textarea").inputValue(),"edited offline");
});

for (const result of ["accepted","unknown","missing"]) test("lost command receipt: "+result,async t=>{
  const {page,log}=await open(t,2);
  log.result=result;
  const input=page.locator("textarea");
  await input.fill("hello");
  await page.locator("#compose .primary").click();
  await page.waitForTimeout(100);
  assert.match(log.commands[0],/^\d+-/);
  await log.close();
  await page.getByText("Messages may be out of date").waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForFunction(()=>document.querySelector("#status").textContent.includes("Working"));
  await page.waitForTimeout(150);
  assert.deepEqual(log.after,[0,3]);
  assert.equal(log.checked,log.commands[0]);
  assert.equal(log.commands.length,result==="missing"?2:1);
  if (result==="missing") {
    assert.equal(log.commands[1],log.checked);
    log.confirm();
  }
  if (result==="unknown") {
    assert.ok(await page.locator("#compose .primary").isDisabled());
    assert.match(await page.locator("#error").textContent(),/delivery/i);
  } else await page.waitForFunction(()=>!document.querySelector("textarea").value);
});

for (const cancel of [true,false]) test(cancel?"cancel before dispatch":"resume a file at its confirmed offset",async t=>{
  const {page,log}=await open(t,2);
  await page.locator("textarea").fill("file");
  await page.locator("#upload").setInputFiles({name:"shop.txt",mimeType:"text/plain",buffer:Buffer.alloc(1048577,65)});
  await page.locator("#compose .primary").click();
  for(let i=0;i<50 && !log.token;i++) await page.waitForTimeout(100);
  assert.deepEqual(log.offsets,[0]);
  await log.close();
  await page.getByText("Messages may be out of date").waitFor();
  if (cancel) await page.locator("#file button").click({timeout:800});
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForFunction(()=>document.querySelector("#status").textContent.includes("Working"));
  if (cancel) {
    assert.equal(log.sent,undefined);
    assert.deepEqual(log.offsets,[0]);
  } else {
    await page.waitForFunction(()=>!document.querySelector("textarea").value);
    assert.equal(log.resumed,log.token);
    assert.equal(log.sent,log.token);
    assert.deepEqual(log.offsets,[0,1048576]);
  }
});

test("replay advances through ordered events before later live updates",async t=>{
  const {page,log}=await open(t,2);
  log.replay={position:5,snapshot:null,events:[4,5].map(seq=>({seq,ev:"chats",data:{one:{id:"shop",title:"old"}}}))};
  await log.close();
  await page.getByText("Messages may be out of date").waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForFunction(()=>document.querySelector("#status").textContent.includes("Working"));
  log.event(6,"Fresh");
  log.event(5,"Stale");
  await page.locator("#back").click();
  await page.getByText("Fresh").first().waitFor();
  assert.deepEqual(log.after,[0,3]);
  assert.deepEqual([...new Set(log.positions)],[3,5,6]);
});
