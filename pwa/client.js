import {receiptAction} from "./sync-state.js";

const encode = value => new TextEncoder().encode(value);
export const PAGE = 50;
export function diagnostics(input) {
  const report = {online:input.online === true, route:"relay"};
  for (const k of ["delay","protocol","position","disconnectAt","received","sent","cacheBytes"]) {
    if (Number.isSafeInteger(input[k]) && input[k]>=0) report[k]=input[k];
  }
  return report;
}

// Hold a lock across Web Crypto calls. IDB transactions auto-commit on await.
export class Client {
  static async open(pc) {
    const db = await new Promise((resolve,reject)=>{
      const req=indexedDB.open("herdr-kit-history",2);
      req.onupgradeneeded=()=>{
        const store=req.result.objectStoreNames.contains("records")
          ?req.transaction.objectStore("records"):req.result.createObjectStore("records");
        store.createIndex("touched","touched");
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        req.result.onversionchange=()=>req.result.close();
        resolve(req.result);
      };
    });
    const client=new Client(db,pc);
    await client.lock(async()=>{
      let slot=await client.get("key");
      if (!slot) {
        const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
        slot={key,generation:crypto.randomUUID()};
        await client.write(store=>store.put(slot,[pc,"key"]));
      }
      client.generation=slot.generation;
    });
    return client;
  }
  constructor(db,pc) {
    this.db=db;
    this.pc=pc;
    this.range=IDBKeyRange.bound([pc],[pc,[]]);
    this.ready=false;
  }
  close() { this.db.close(); }
  lock(fn) { return navigator.locks.request("kit-history",fn); }
  write(fn,mode="readwrite") {
    return new Promise((resolve,reject)=>{
      const tx=this.db.transaction("records",mode);
      tx.oncomplete=()=>resolve(request?.result);
      tx.onabort=()=>reject(tx.error);
      const request=fn(tx.objectStore("records"));
    });
  }
  get(name) { return this.write(s=>s.get([this.pc,name]),"readonly"); }
  rows() { return this.write(s=>s.getAll(this.range),"readonly"); }
  async key() {
    const slot=await this.get("key");
    if (!slot || slot.generation!==this.generation) throw Error("Revoked");
    return slot.key;
  }
  async save(name,value,disposable=false) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const body=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encode(name)},
      await this.key(),encode(JSON.stringify(value)));
    await this.write(s=>{
      s.put({name,body,iv},[this.pc,name]);
      s.put({pc:this.pc,name,bytes:body.byteLength+iv.length,disposable,touched:Date.now()},[this.pc,"size",name]);
    });
  }
  async read(name) {
    const row=await this.get(name);
    if (!row) return null;
    const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:row.iv,additionalData:encode(name)},
      await this.key(),row.body);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  draft(chat,draft,scroll) {
    return this.lock(()=>this.save("view:"+chat,{draft,scroll}));
  }
  async cache(chat,items,pinned) {
    await this.lock(()=>this.save("history:"+chat,{items:pinned?items:items.slice(-500)},!pinned));
    return this.trim();
  }
  async page(chat,items,pinned) {
    await this.lock(async()=>{
      const key="history:"+chat;
      const old=(await this.read(key))?.items||[];
      const merged=[...new Map([...items,...old].map(item=>[item.id,item])).values()];
      await this.save(key,{items:pinned?merged:merged.slice(-500)},!pinned);
    });
    return this.trim();
  }
  async count(chat) { return (await this.read("history:"+chat))?.items.length??0; }
  trim(limit=1_000_000_000) {
    return this.lock(async()=>{
      const rows=await this.write(s=>s.index("touched").getAll(),"readonly");
      let used=rows.reduce((n,row)=>n+row.bytes,0);
      const space=await navigator.storage?.estimate?.();
      if (space?.quota) limit=Math.min(limit,Math.max(0,used+space.quota*0.9-space.usage));
      for (const row of rows) {
        if (used<=limit) break;
        if (row.disposable && row.pc) {
          await this.write(s=>{
            s.delete([row.pc,row.name]);
            s.delete([row.pc,"size",row.name]);
          });
          used-=row.bytes;
        }
      }
      return used;
    });
  }
  update(action) {
    return this.lock(async()=>{
      const state=await this.read("state")??{position:0,queue:[]};
      const result=action(state,state.queue);
      await this.save("state",state);
      return result;
    });
  }
  sync(sequence) {
    return this.update(state=>{
      this.ready=false;
      let position=state.position;
      for (const seq of sequence) {
        if (!Number.isSafeInteger(seq)||seq<0) return;
        if (seq<=position) continue;
        if (seq!==++position) return;
      }
      state.position=position;
      this.ready=true;
    });
  }
  enqueue(chat,command,text) {
    return this.update((_,queue)=>{
      if (!text.trim()||text.length>120000) throw Error("Invalid message");
      if (!queue.some(e=>e.command===command)) queue.push({chat,command,text,status:"waiting"});
    });
  }
  cancel(command) {
    return this.update((state,queue)=>{
      state.queue=queue.filter(e=>e.command!==command||e.status!=="waiting");
    });
  }
  flush() {
    return this.update((_,[entry])=>{
      if (!this.ready||!entry) return null;
      if (entry.status!=="waiting") return "query:"+entry.command;
      entry.status="sending";
      return "send:"+entry.command;
    });
  }
  receipt(command,result) {
    return this.update((state,queue)=>{
      const entry=queue[0];
      if (!entry||entry.command!==command||entry.status==="waiting") return;
      const action=receiptAction(result,{unknown:entry.status==="unknown"});
      if (action==="hold") entry.status="unknown";
      else if (action==="retry") entry.status="waiting";
      else {
        entry.status=action;
        state.last=queue.shift();
      }
    });
  }
  revoke() { return this.lock(()=>this.write(s=>s.delete(this.range))); }
}
