package kit

import androidx.room.withTransaction
import org.json.JSONArray
import org.json.JSONObject

class Client(private val db: Vault, private val pc: String) {
    private val dao = db.entries()
    private val box = Box(pc)
    private var ready = false
    private var revoked = false

    suspend fun read(name: String) = db.withTransaction { box.load(dao, name) }

    private suspend fun save(name: String, data: JSONObject, disposable: Boolean = false) {
        check(!revoked)
        box.save(dao, name, data, disposable)
    }

    internal suspend fun rememberThreads(rows: JSONArray) = db.withTransaction {
        val threads = JSONObject()
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            threads.put(row.getString("id"),row)
        }
        save("threads",threads)
    }

    internal suspend fun saveIdentity(value: JSONObject) = db.withTransaction { save("device", value) }

    internal suspend fun apply(batch: JSONArray, position: Long, snapshot: JSONArray? = null) = db.withTransaction {
        ready = false
        require(position in 0..9007199254740991L)
        val state = box.load(dao, "state") ?: JSONObject().put("position", 0).put("queue", JSONArray())
        var cursor = state.getLong("position")
        val threads = if (snapshot != null) JSONObject() else box.load(dao, "threads") ?: JSONObject()
        if (snapshot != null) {
            require(batch.length() == 0)
            for (i in 0 until snapshot.length()) {
                val row = snapshot.getJSONObject(i)
                threads.put(row.getString("id"), row)
            }
            cursor = position
        }
        for (i in 0 until batch.length()) {
            val event = batch.getJSONObject(i)
            val seq = event.getLong("seq")
            require(seq in 1..9007199254740991L)
            if (seq <= cursor) continue
            require(seq == ++cursor)
            val name = event.getString("ev")
            val data = event.optJSONObject("data") ?: continue
            if (name == "chats") {
                val row = data.optJSONObject("one") ?: continue
                threads.put(row.getString("id"), row)
            } else if (name.startsWith("chat:")) {
                val id = name.removePrefix("chat:")
                val old = box.load(dao, "history:$id")
                val items = data.optJSONObject("snapshot")?.getJSONArray("items") ?: old?.getJSONArray("items") ?: JSONArray()
                data.optJSONObject("item")?.let { row ->
                    val index = (0 until items.length()).firstOrNull {
                        items.getJSONObject(it).get("id") == row.get("id")
                    } ?: items.length()
                    items.put(index,row)
                }
                cache(id,items,old?.optBoolean("pinned") == true)
            }
        }
        require(cursor == position)
        save("threads", threads)
        save("state",state.put("position",position))
        ready = true
    }

    suspend fun draft(chat: String, draft: String, scroll: Int) = db.withTransaction {
        save("view:$chat", JSONObject().put("draft", draft).put("scroll", scroll))
    }

    suspend fun cache(chat: String, items: JSONArray, pinned: Boolean) = db.withTransaction {
        val start = if (pinned) 0 else maxOf(0, items.length() - 500)
        val kept = JSONArray()
        for (i in start until items.length()) kept.put(items.get(i))
        save("history:$chat", JSONObject().put("items", kept).put("pinned",pinned), !pinned)
        trim()
    }

    suspend fun page(chat: String, items: JSONArray, pinned: Boolean) = db.withTransaction {
        val old = box.load(dao,"history:$chat")?.getJSONArray("items") ?: JSONArray()
        val merged = linkedMapOf<String,JSONObject>()
        for (page in listOf(items,old)) {
            for (i in 0 until page.length()) {
                val row = page.getJSONObject(i)
                merged[row.getString("id")] = row
            }
        }
        cache(chat,JSONArray(merged.values.toList()),pinned)
    }

    suspend fun count(chat: String) = read("history:$chat")?.getJSONArray("items")?.length() ?: 0

    suspend fun trim(limit: Long = 1_000_000_000L): Long = db.withTransaction {
        val sizes = dao.sizes()
        var used = sizes.sumOf { it.bytes }
        for (s in sizes) {
            if (used <= limit) break
            if (s.disposable) {
                dao.remove(s.pc, s.name)
                used -= s.bytes
            }
        }
        used
    }

    private suspend fun <T> update(action: (JSONObject, JSONArray) -> T): T = db.withTransaction {
        val state = box.load(dao, "state") ?: JSONObject().put("position", 0).put("queue", JSONArray())
        val result = action(state, state.getJSONArray("queue"))
        save("state", state)
        result
    }

    suspend fun enqueue(chat: String, command: String, text: String) = update { _, queue ->
        require(text.isNotBlank() && text.length <= 120000)
        if ((0 until queue.length()).none { queue.getJSONObject(it).getString("command") == command }) {
            queue.put(JSONObject().put("chat", chat).put("text", text).put("command", command).put("status", "waiting"))
        }
    }

    suspend fun cancel(command: String) = update { _, queue ->
        for (i in 0 until queue.length()) {
            val entry = queue.getJSONObject(i)
            if (entry.getString("command") == command && entry.getString("status") == "waiting") {
                queue.remove(i)
                break
            }
        }
    }

    suspend fun flush(): String? = update { _, queue ->
        val entry = queue.optJSONObject(0) ?: return@update null
        if (!ready) return@update null
        val id = entry.getString("command")
        if (entry.getString("status") != "waiting") return@update "query:$id"
        entry.put("status", "sending")
        "send:$id"
    }

    suspend fun receipt(command: String, result: String) = update { state, queue ->
        val entry = queue.optJSONObject(0) ?: return@update
        if (entry.getString("command") != command || entry.getString("status") == "waiting") return@update
        when (result) {
            "accepted", "error" -> {
                state.put("last", entry.put("status", result))
                queue.remove(0)
            }
            "missing" -> if (entry.getString("status") != "unknown") entry.put("status", "waiting")
            else -> entry.put("status", "unknown")
        }
    }

    suspend fun revoke() = db.withTransaction {
        revoked = true
        ready = false
        dao.clear(pc)
        box.destroy()
    }
}
