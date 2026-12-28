import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { kit, mobile } from "./assets.js";

const root=process.argv[2];
if (!root) throw Error("Usage: npm run sync -- <Kit checkout>");
const git=(...args)=>execFileSync("git",["-C",root,...args]);
const rev=git("rev-parse","HEAD").toString().trim();
mkdirSync("pwa",{recursive:true});
const copy=(from,to)=>writeFileSync(to,git("show",rev+":"+from));
for (const name of kit) copy("herdr/mods/kit/"+name,"pwa/"+name);
for (const name of mobile) copy("mobile/"+name,"pwa/"+name);
copy("mobile/protocol-examples.json","tests/protocol-examples.json");
copy("LICENSE","LICENSE");
writeFileSync("KIT_REVISION",rev+"\n");
