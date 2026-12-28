package kit

import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ClientTest {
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
                "count" -> assertEquals(a.getInt(2), client.count(id))
                "cache" -> {
                    client.cache(id, JSONArray((1..a.getInt(2)).toList()), a.getBoolean(3))
                    assertEquals(a.getInt(4), client.count(id))
                }
                "flush" -> assertEquals(if (a.isNull(1)) null else id, client.flush())
                "sync" -> {
                    client.sync(a.getJSONArray(2))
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
