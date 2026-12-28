import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("encrypted queue and local history survive a restart", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("https://shop.example/**", route => {
    const path = new URL(route.request().url()).pathname;
    return path === "/" ? route.fulfill({contentType:"text/html", body:"<!doctype html>"})
      : route.fulfill({path:resolve("pwa",path.slice(1))});
  });
  await page.goto("https://shop.example/");
  await page.evaluate(async cases => {
    const {Client,diagnostics} = await import("/client.js");
    const equal = (a,b) => {if (a !== b) throw Error(JSON.stringify([a,b]));};
    let client = await Client.open("studio");
    const other = await Client.open("air");
    await other.draft("shop","other",1);
    await other.cache("shop",[1,2],false);
    await other.cache("site",[3],true);
    equal(JSON.stringify(diagnostics({secret:"secret",route:"secret",delay:12})).includes("secret"),false);
    for (const [action,id,x,y,z] of cases) {
      switch (action) {
        case "restart": {
          const rows = await client.rows();
          equal(rows.some(row => new TextDecoder().decode(row.body).includes("private")),false);
          client.close();
          client = await Client.open("studio");
          break;
        }
        case "restore": {
          const view = await client.read("view:"+id);
          equal(view.draft,x);
          equal(view.scroll,y);
          break;
        }
        case "cache":
          await client.cache(id,Array.from({length:x},(_,i)=>i),y);
          equal(await client.count(id),z);
          break;
        case "page":
          await client.page(id,Array.from({length:50},(_,i)=>({id:String(i-x)})),true);
          equal(await client.count(id),y);
          equal((await client.read("history:"+id)).items[0].id,String(-x));
          break;
        case "count": equal(await client.count(id),x); break;
        case "flush": equal(await client.flush(),id); break;
        case "sync":
          await client.sync(x);
          equal((await client.read("state")).position,y);
          break;
        case "revoke":
          await client.revoke();
          equal((await client.rows()).length,0);
          equal((await other.read("view:shop")).draft,"other");
          equal(await other.count("shop"),0);
          equal(await other.count("site"),1);
          break;
        default: await client[action](id,x,y);
      }
    }
  },JSON.parse(readFileSync(new URL("./client.json",import.meta.url))));
});
