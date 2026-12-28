package kit

import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ClientTest {
    @Test fun rollbackOnGap() = runBlocking {
        val env = InstrumentationRegistry.getInstrumentation()
        val db = Room.inMemoryDatabaseBuilder(env.targetContext,Vault::class.java).build()
        val client = Client(db,"site")
        val event = org.json.JSONObject().put("seq",1).put("ev","chat:shop")
            .put("data",org.json.JSONObject().put("item",org.json.JSONObject().put("id","m1").put("text","private")))
        val invalid = JSONArray().put(event).put(org.json.JSONObject().put("seq",3).put("ev","usage"))
        assertTrue(runCatching { client.apply(invalid,3) }.isFailure)
        assertEquals(0,client.count("shop"))
        val valid = JSONArray().put(event)
        client.apply(valid,1)
        client.apply(valid,1)
        assertEquals(1,client.count("shop"))
        val other = Client(db,"air")
        other.draft("shop","other",7)
        other.cache("shop",JSONArray(listOf(1,2)),false)
        other.cache("site",JSONArray(listOf(3)),true)
        client.trim(0)
        client.revoke()
        assertEquals(0,other.count("shop"))
        assertEquals(1,other.count("site"))
        assertEquals("other",other.read("view:shop")!!.getString("draft"))
        other.revoke()
        db.close()
    }

    @Test fun scenarios() = runBlocking {
        val env = InstrumentationRegistry.getInstrumentation()
        val cases = JSONArray(env.context.assets.open("client.json").bufferedReader().use { it.readText() })
        fun open() = Room.databaseBuilder(env.targetContext, Vault::class.java, "test").build()
        var db = open()
        var client = Client(db, "studio")
        for (i in 0 until cases.length()) {
            val a = cases.getJSONArray(i)
            val id = a.optString(1)
            when (a.getString(0)) {
                "restart" -> {
                    assertFalse(db.entries().all("studio").any { String(it.body).contains("private") })
                    db.close()
                    db = open()
                    client = Client(db, "studio")
                }
                "restore" -> {
                    val view = client.read("view:$id")!!
                    assertEquals(a.getString(2), view.getString("draft"))
                    assertEquals(a.getInt(3), view.getInt("scroll"))
                }
                "page" -> {
                    val rows = JSONArray()
                    for (n in 0 until 50) rows.put(org.json.JSONObject().put("id",(n-a.getInt(2)).toString()))
                    client.page(id,rows,true)
                    assertEquals(a.getInt(3),client.count(id))
                    assertEquals((-a.getInt(2)).toString(),client.read("history:$id")!!.getJSONArray("items").getJSONObject(0).getString("id"))
                }
                "count" -> assertEquals(a.getInt(2), client.count(id))
                "cache" -> {
                    client.cache(id, JSONArray((1..a.getInt(2)).toList()), a.getBoolean(3))
                    assertEquals(a.getInt(4), client.count(id))
                }
                "flush" -> assertEquals(if (a.isNull(1)) null else id, client.flush())
                "sync" -> {
                    val seq = a.getJSONArray(2)
                    val events = JSONArray()
                    for (n in 0 until seq.length()) {
                        events.put(org.json.JSONObject().put("seq",seq.getLong(n)).put("ev","usage"))
                    }
                    val result = runCatching { client.apply(events,seq.getLong(seq.length()-1)) }
                    assertEquals(a.getLong(3) != a.getLong(1),result.isSuccess)
                    assertEquals(a.getLong(3), client.read("state")!!.getLong("position"))
                }
                "draft" -> client.draft(id, a.getString(2), a.getInt(3))
                "enqueue" -> client.enqueue(id, a.getString(2), a.getString(3))
                "cancel" -> client.cancel(id)
                "receipt" -> client.receipt(id, a.getString(2))
                "trim" -> client.trim(a.getLong(1))
                "revoke" -> {
                    client.revoke()
                    assertTrue(db.entries().all("studio").isEmpty())
                }
                else -> error("Unrecognised scenario")
            }
        }
        db.close()
    }
}
