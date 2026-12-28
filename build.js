import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { create } from "tar";
import { kit, mobile, local } from "./assets.js";

const cwd="dist/site";
mkdirSync(cwd,{recursive:true});
const files=[...kit,...mobile,...local];
for (const name of files) copyFileSync("pwa/"+name,cwd+"/"+name);
copyFileSync("LICENSE",cwd+"/LICENSE");
files.push("LICENSE");
for (const [name,source] of [["markdown-it","markdown-it.min.js"],["jsqr","jsQR.js"]]) {
  const pkg="node_modules/"+name;
  copyFileSync(pkg+"/dist/"+source,cwd+"/"+name+".js");
  copyFileSync(pkg+"/LICENSE",cwd+"/LICENSE-"+name);
  files.push(name+".js","LICENSE-"+name);
}
const file="dist/pwa.tar.gz";
await create({cwd,file,gzip:true,portable:true,noMtime:true},files.sort());
const hash=createHash("sha256").update(readFileSync(file)).digest("hex");
writeFileSync(file+".sha256",hash+"  pwa.tar.gz\n");
