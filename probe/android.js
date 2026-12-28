import cases from "./cases.js";
import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";

const adb = (...args) => execFileSync("adb",args,{encoding:"utf8"}).trim();
const root = "/data/local/tmp";
writeFileSync("target/cases", cases.map(([input]) => JSON.stringify(input)).join("\n"));
adb("push","target/cases","target/probe.jar","target/x86_64-linux-android/release/libprobe.so",root+"/");
const samples = {jni:[],java:[]};
for (let i=0; i<15; ++i) {
  for (const mode of i%2 ? ["jni","java"] : ["java","jni"]) {
    const [elapsed,...lines] = adb("shell","dalvikvm","-cp",root+"/probe.jar",
      "Probe",mode,root+"/cases",root+"/libprobe.so").split(/\r?\n/);
    assert.deepEqual(lines.map(line=>JSON.parse(line)), cases.map(([,expected])=>expected));
    assert.ok(Number(elapsed)>0);
    samples[mode].push(Number(elapsed));
  }
}
console.log("Android",cases.length,JSON.stringify(samples));
