import {receiptAction} from "../pwa/sync-state.js";

export function run(input) {
  let version, after = 0, pending, ready = false;
  const queue = new Map(), out = [];
  function dispatch(item) {
    pending = item;
    out.push("send "+item.command);
  }
  function ack(position) {
    after = position;
    out.push("ack "+position);
  }
  function close() {
    ready = false;
    out.push("close");
  }
  for (const m of input) {
    if (m.id === 0) {
      version = m.protocol ?? 1;
      ready = false;
      if (version !== 2 && pending) pending.unknown = true;
      out.push(version === 2 ? "sync "+after : version === 1 ? "legacy" : "unsupported");
    } else if (m.restart) {
      after = 0;
      ready = false;
      queue.clear();
      if (pending) pending.restored = true;
    } else if (m.op === "chat.send") {
      if (version === 1 && !pending) out.push("send legacy");
      if (version === 2 && pending?.command !== m.command) queue.set(m.command,{...m});
    } else if (m.flush && ready && !pending && queue.size) {
      dispatch(queue.values().next().value);
      queue.delete(pending.command);
    } else if ("position" in m && version === 2) {
      if (!Number.isSafeInteger(m.position) || m.position < 0) { close(); continue; }
      if (!m.snapshot) {
        if (after + m.events.length !== m.position ||
            m.events.some((e,i) => e.seq !== after+i+1)) { close(); continue; }
        for (const e of m.events) out.push("apply "+e.seq);
      }
      ready = true;
      ack(m.position);
      if (pending) out.push("query "+pending.command);
    } else if (ready && m.seq > after) {
      if (m.seq !== after+1) { close(); continue; }
      out.push("apply "+m.seq);
      ack(m.seq);
    } else if (ready && m.result && pending?.command === m.command) {
      const action = receiptAction(m.result,pending);
      if (action === "retry") dispatch(pending);
      else {
        out.push(action);
        if (action === "hold") pending.unknown = true;
        else pending = null;
      }
    }
  }
  return out;
}
