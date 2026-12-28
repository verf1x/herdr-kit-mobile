import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {gzipSync} from "node:zlib";
import {chromium} from "playwright";
import cases from "./cases.js";

const paths = {
  "/probe.wasm": "target/wasm32-unknown-unknown/release/probe.wasm",
  "/local.js": "local.js",
  "/pwa/sync-state.js": "../pwa/sync-state.js",
  "/shared.js": "shared.js"
};
const files = new Map();
for (const [url,path] of Object.entries(paths)) {
  const data = readFileSync(new URL(path,import.meta.url));
  files.set(url,gzipSync(data,{level:9}));
  console.log(url,data.length,files.get(url).length);
}
const server = createServer(({url},res) => {
  if (url === "/") {
    res.writeHead(200,{"Content-Type":"text/html"});
    res.end("<!doctype html><title>Sync probe</title>");
  } else if (files.has(url)) {
    res.writeHead(200,{
      "Content-Type":url.endsWith(".wasm") ? "application/wasm" : "text/javascript",
      "Content-Encoding":"gzip","Cache-Control":"no-store"
    });
    res.end(files.get(url));
  } else res.writeHead(404).end();
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
try {
  const samples = {local:[],shared:[]};
  for (let i=0; i<15; ++i) {
    for (const mode of i%2 ? ["shared","local"] : ["local","shared"]) {
      const browser = await chromium.launch();
      try {
        if (!i && mode==="local") console.log("Chromium",browser.version());
        const page = await browser.newPage();
        await page.goto("http://127.0.0.1:"+server.address().port);
        const {elapsed,results} = await page.evaluate(async ({mode,inputs}) => {
          const start = performance.now();
          const {run} = await import("/"+mode+".js");
          const execute = text => run(mode==="local" ? JSON.parse(text) : text);
          const first = execute(inputs[0]);
          const elapsed = performance.now()-start;
          return {elapsed,results:[first,...inputs.slice(1).map(execute)]};
        },{mode,inputs:cases.map(([input])=>JSON.stringify(input))});
        assert.deepEqual(results,cases.map(([,expected])=>expected));
        samples[mode].push(+elapsed.toFixed(2));
      } finally {
        await browser.close();
      }
    }
  }
  console.log("Browser",cases.length,JSON.stringify(samples));
} finally {
  server.close();
}
