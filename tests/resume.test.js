import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";

async function open(t) {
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
      if (raw==="key") return reply({id:0,ok:true,data:[state]});
      const m=JSON.parse(raw);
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
