use serde_json::Value;

#[derive(Default)]
struct Receipt {
    id: String,
    restored: bool,
    unknown: bool,
}

fn run(text: &str) -> String {
    let input: Vec<Value> = serde_json::from_str(text).unwrap();
    let mut out = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    let mut pending: Option<Receipt> = None;
    let (mut version, mut after, mut ready) = (0, 0, false);
    for m in &input {
        let id = m["command"].as_str().unwrap_or_default();
        if m["id"] == 0 {
            version = m["protocol"].as_u64().unwrap_or(1);
            ready = false;
            if version != 2 {
                if let Some(p) = pending.as_mut() {
                    p.unknown = true;
                }
            }
            out.push(match version {
                1 => "legacy".into(),
                2 => format!("sync {after}"),
                _ => "unsupported".into(),
            });
        } else if m["restart"] == true {
            after = 0;
            ready = false;
            queue.clear();
            if let Some(p) = pending.as_mut() {
                p.restored = true;
            }
        } else if m["op"] == "chat.send" {
            if version == 1 && pending.is_none() {
                out.push("send legacy".into());
            }
            if version == 2 && !pending.as_ref().is_some_and(|p| p.id == id) && !queue.contains(&id)
            {
                queue.push_back(id);
            }
        } else if m["flush"] == true && ready && pending.is_none() {
            if let Some(next) = queue.pop_front() {
                pending = Some(Receipt {
                    id: next.into(),
                    ..Default::default()
                });
                out.push(format!("send {next}"));
            }
        } else if version == 2 && m.get("position").is_some() {
            let position = m["position"].as_u64().unwrap_or(u64::MAX);
            let events = m["events"].as_array().unwrap();
            let replay = m["snapshot"].is_null();
            ready = position <= 9007199254740991
                && (!replay
                    || (position == after + events.len() as u64
                        && events
                            .iter()
                            .enumerate()
                            .all(|(i, e)| e["seq"] == after + i as u64 + 1)));
            if !ready {
                out.push("close".into());
                continue;
            }
            if replay {
                for seq in after + 1..=position {
                    out.push(format!("apply {seq}"));
                }
            }
            after = position;
            out.push(format!("ack {after}"));
            if let Some(p) = &pending {
                out.push(format!("query {}", p.id));
            }
        } else if ready && m["seq"].as_u64().unwrap_or_default() > after {
            if m["seq"] != after + 1 {
                ready = false;
                out.push("close".into());
            } else {
                after += 1;
                out.push(format!("apply {after}"));
                out.push(format!("ack {after}"));
            }
        } else if ready && m.get("result").is_some() {
            let Some(p) = pending.as_mut().filter(|p| p.id == id) else {
                continue;
            };
            match m["result"].as_str().unwrap() {
                "accepted" | "error" => {
                    out.push(m["result"].as_str().unwrap().into());
                    pending = None;
                }
                "missing" if !p.unknown && p.restored => {
                    out.push("error".into());
                    pending = None;
                }
                "missing" if !p.unknown => out.push(format!("send {id}")),
                _ => {
                    p.unknown = true;
                    out.push("hold".into());
                }
            }
        }
    }
    serde_json::to_string(&out).unwrap()
}

#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub extern "system" fn Java_Probe_run(
    mut env: jni::JNIEnv,
    _: jni::objects::JClass,
    input: jni::objects::JString,
) -> jni::sys::jstring {
    let text: String = env.get_string(&input).unwrap().into();
    env.new_string(run(&text)).unwrap().into_raw()
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;
    thread_local! {
        static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }
    #[no_mangle]
    pub extern "C" fn buffer(len: usize) -> *mut u8 {
        BUFFER.with_borrow_mut(|b| {
            if len > 0 {
                b.resize(len, 0);
            }
            b.as_mut_ptr()
        })
    }
    #[no_mangle]
    pub extern "C" fn process() -> usize {
        BUFFER.with_borrow_mut(|b| {
            *b = super::run(std::str::from_utf8(b).unwrap()).into_bytes();
            b.len()
        })
    }
}
