import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const { KIT_TEST_BIN: engine, KIT_TEST_SSH: ssh, KIT_TEST_ORIGIN: origin,
  KIT_TEST_SSH_DIR: directory, KIT_TEST_LOCAL_PORT: port, KIT_TEST_CERT: pin } = process.env;

async function until(read) {
  for (let i=0; i<80; i++) {
    const value=read();
    if (value) return value;
    await sleep(100);
  }
  assert.fail("Timed out waiting for the desktop gateway");
}

// Opt in only with a dedicated test relay and SSH identity.
test("a real paired PWA recovers its draft and obeys revocation", {skip:!engine, timeout:60000}, async t=>{
  assert.ok(ssh && directory && origin && new URL(origin).protocol==="https:");
  const state=mkdtempSync(join(tmpdir(),"shop-"));
  const env={...process.env,HERDR_KIT_STATE:state,HERDR_APP_HOME:state,HOME:state,USERPROFILE:state,PATH:directory};
  const run=(...args)=>execFileSync(engine,args,{env,encoding:"utf8",timeout:10000});
  const mobile=(...args)=>JSON.parse(run("mobile",...args));
  t.after(async()=>{
    run("stop");
    await sleep(1200);
    rmSync(state,{recursive:true,force:true,maxRetries:10});
  });
  mobile("configure",ssh,origin);
  mobile("on");
  const {code}=mobile("pair");
  run("ensure");
  await until(()=>mobile("status").offer?.ready);

  const address=JSON.parse(readFileSync(join(state,"daemon.json")));
  const local=new WebSocket("ws://127.0.0.1:"+address.port);
  await once(local,"open");
  const reply=once(local,"message");
  local.send(JSON.stringify({token:address.token}));
  local.send(JSON.stringify({op:"chat.new",id:12,cwd:state,title:"Bench",agent:"codex"}));
  const [response]=await reply;
  local.close();
  assert.equal(JSON.parse(response.data)[0].ok,true);

  const args=[];
  if (port) args.push("--host-resolver-rules=MAP "+new URL(origin).hostname+":443 127.0.0.1:"+port,"--no-proxy-server");
  if (pin) args.push("--ignore-certificate-errors-spki-list="+pin);
  const browser=await chromium.launch({channel:"chromium",args});
  t.after(()=>browser.close());
  const page=await browser.newPage({locale:"en-US",viewport:{width:400,height:720}});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(origin+"/#pair="+code);
  await page.locator("#verify output").waitFor();
  await page.evaluate(async()=>{ await navigator.serviceWorker.ready; });
  const pending=await until(()=>mobile("status").pending);
  assert.equal((await page.locator("#verify output").innerText()).replaceAll(" ",""),pending.pin);
  mobile("approve",pending.id);
  await page.getByText("Threads",{exact:true}).first().click();
  await page.locator(".thread").first().click();
  const field=page.locator("textarea");
  await field.fill("remember this");
  mobile("off");
  await page.getByText("Messages may be out of date",{exact:true}).waitFor();
  assert.equal(await field.inputValue(),"remember this");
  mobile("on");
  await until(()=>mobile("status").online);
  await page.waitForFunction(()=>!document.querySelector("#compose .primary").disabled,null,{timeout:20000});
  assert.equal(await field.inputValue(),"remember this");
  mobile("revoke",pending.id);
  await page.locator("#login").waitFor();
  assert.deepEqual(errors,[]);
});
