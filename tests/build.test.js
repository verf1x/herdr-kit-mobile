import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extract } from "tar";
import { runInNewContext } from "node:vm";

test("two standalone builds yield the same licensed, complete service worker shell",async t=>{
  const build=()=>{
    execFileSync(process.execPath,["build.js"]);
    return readFileSync("dist/pwa.tar.gz");
  };
  assert.deepEqual(build(),build());
  const cwd=mkdtempSync(join(tmpdir(),"shop-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  await extract({file:"dist/pwa.tar.gz",cwd});
  const read=name=>readFileSync(join(cwd,name),"utf8");
  const shell=runInNewContext(read("sw.js")+"\nshell",{self:{}});
  for (const url of shell) assert.ok(read(url==="/"?"index.html":url).length,url);
  assert.match(read("ru.js"),/Нет связи/);
  assert.match(read("LICENSE"),/Kirill Sachkov/);
  for (const name of ["markdown-it","jsqr"]) assert.match(read("LICENSE-"+name),/Copyright/i);
});
