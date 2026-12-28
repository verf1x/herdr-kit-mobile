package kit

import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.UUID

internal fun invitation(origin: String, scanned: String): String? {
    val prefix = "$origin/#pair="
    if (!scanned.startsWith(prefix)) return null
    return scanned.removePrefix(prefix).replace(Regex("[\\s-]"), "").uppercase()
        .takeIf { it.matches(Regex("[A-Z2-7]{16}")) }
}

internal data class Diagnostics(
    val online: Boolean, val protocol: Int, val position: Long,
    val received: Long, val sent: Long, val cacheBytes: Long,
    val delay: Long?, val disconnectAt: Long?
) {
    fun report() = JSONObject().put("online",online).put("route","relay")
        .put("protocol",protocol).put("position",position)
        .put("received",received).put("sent",sent).put("cacheBytes",cacheBytes)
        .put("delay",delay).put("disconnectAt",disconnectAt)
}

// One owner per computer. A reconnect always creates a new Session.
internal class Relay(private val client: Client, private val http: OkHttpClient) {
    private val outgoing = Channel<JSONObject>(32)
    fun request(message: JSONObject) = connected && outgoing.trySend(message).isSuccess
    private var next = 0L
    private var sent = 0L
    private var received = 0L
    private var position = 0L
    @Volatile private var connected = false
    private var disconnectAt: Long? = null
    private var latency: Long? = null
    suspend fun diagnostics() = Diagnostics(connected,2,position,received,sent,
        client.trim(Long.MAX_VALUE),latency,disconnectAt)

    suspend fun connect(origin: String, code: String?, compare: (String) -> Unit, event: suspend (JSONObject) -> Unit) =
        withContext(Dispatchers.IO) {
            require(origin.matches(Regex("https://[a-z0-9.:-]+")))
            val identity = if (code != null) {
                require(code.matches(Regex("[A-Z2-7]{16}")))
                val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
                JSONObject().put("private",encode(pair.private.encoded))
                    .put("public",phone(pair.public as ECPublicKey).getString("key"))
                    .put("origin",origin).put("stream",UUID.randomUUID().toString())
            } else requireNotNull(client.read("device"))
            require(identity.getString("origin") == origin)
            val host = if (code == null) identity.getString("host") else route("pair",code)
            val request = Request.Builder().url("$origin/socket").header("Origin",origin).build()
            val input = Channel<String>(16)
            var revoked = false
            val socket = http.newBuilder().followRedirects(false).build().newWebSocket(request,object: WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send("v2:$host") }
                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (text.length > 16*1024*1024 || !input.trySend(text).isSuccess) {
                        input.close(IOException())
                        webSocket.cancel()
                    }
                }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    revoked = code == 4003
                    input.close()
                    webSocket.close(1000,null)
                }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { input.close(IOException()) }
            })
            try {
                val computer = JSONObject(withTimeout(15000) { input.receive() }.also { require(it.length <= 1024) })
                val desktop = route("host",computer.getString("key"))
                if (code == null) require(host == desktop)
                val privateKey = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(decode(identity.getString("private"))))
                val hello = JSONObject().put("key",identity.getString("public"))
                    .put("nonce",encode(ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }))
                val session = Session(privateKey,computer,hello,origin,code ?: "")
                hello.put("proof",session.seal(JSONObject().put("name","Android").toString()))
                check(socket.send(hello.toString()))
                if (code != null) {
                    require(JSONObject(session.open(withTimeout(15000) { input.receive() })).optBoolean("waiting"))
                    client.saveIdentity(identity.put("host",desktop))
                    compare(session.pin)
                }
                require(JSONObject(session.open(withTimeout(600000) { input.receive() })).optBoolean("ready"))
                fun send(data: JSONObject) {
                    val frame = session.seal(data.toString())
                    check(socket.send(frame))
                    sent += frame.length
                }
                var initial = JSONArray()
                var synchronizing = -1L
                var commandId = -1L
                var command = ""
                var probe = -1L
                var began = 0L
                suspend fun flush() {
                    if (!connected || commandId >= 0) return
                    val action = client.flush() ?: return
                    val entry = client.read("state")!!.getJSONArray("queue").getJSONObject(0)
                    command = entry.getString("command")
                    require(command == action.substringAfter(':'))
                    val call = JSONObject().put("chat",entry.getString("chat")).put("command",command)
                    if (action.startsWith("query:")) call.put("op","command.status")
                    else call.put("op","chat.send").put("text",entry.getString("text"))
                    commandId = ++next
                    send(call.put("id",commandId))
                }
                while (true) {
                    val frame = kotlinx.coroutines.selects.select<String?> {
                        input.onReceiveCatching { it.getOrThrow() }
                        if (connected) outgoing.onReceive { data ->
                            when (data.optString("op")) {
                                "flush" -> flush()
                                "ping" -> {
                                    probe = ++next
                                    began = android.os.SystemClock.elapsedRealtime()
                                    send(data.put("id",probe))
                                }
                                else -> send(data.put("id",++next))
                            }
                            null
                        }
                    } ?: continue
                    received += frame.length
                    val batch = JSONArray(session.open(frame))
                    val events = JSONArray()
                    for (i in 0 until batch.length()) {
                        val m = batch.getJSONObject(i)
                        val id = m.optLong("id",-2)
                        if (id == 0L) {
                            require(m.getInt("protocol") == 2)
                            initial = m.getJSONArray("data")
                            position = client.read("state")?.getLong("position") ?: 0
                            synchronizing = ++next
                            send(JSONObject().put("op","sync").put("id",synchronizing)
                                .put("stream",identity.getString("stream")).put("after",position))
                        } else if (id == synchronizing && id > 0) {
                            val data = m.getJSONObject("data")
                            val target = data.getLong("position")
                            client.apply(data.getJSONArray("events"),target,data.optJSONArray("snapshot"))
                            if (!data.has("snapshot")) client.rememberThreads(initial)
                            position = target
                            send(JSONObject().put("op","sync.ack").put("position",position))
                            connected = true
                            send(JSONObject().put("op","mobile.projects").put("id",++next))
                            flush()
                        } else if (id == commandId && id > 0) {
                            val result = m.optString("status",m.optString("data","unknown"))
                            client.receipt(command,result)
                            commandId = -1L
                            if (result == "accepted" || result == "error" ||
                                (result == "missing" && client.read("state")!!.getJSONArray("queue")
                                    .optJSONObject(0)?.optString("status") == "waiting")) flush()
                        } else if (id == probe && id > 0) {
                            latency = android.os.SystemClock.elapsedRealtime() - began
                        }
                        if (m.has("seq")) events.put(m) else event(m)
                    }
                    if (events.length() > 0) {
                        val target = maxOf(position,events.getJSONObject(events.length()-1).getLong("seq"))
                        client.apply(events,target)
                        for (i in 0 until events.length()) {
                            val m = events.getJSONObject(i)
                            if (m.getLong("seq") > position) {
                                event(m)
                                position = m.getLong("seq")
                            }
                        }
                        send(JSONObject().put("op","sync.ack").put("position",position))
                    }
                    val first = batch.getJSONObject(0)
                    if (!first.optBoolean("part") && first.optString("ev") != "desktop.theme") send(JSONObject().put("ack",1))
                }

            } finally {
                connected = false
                disconnectAt = System.currentTimeMillis()
                while (outgoing.tryReceive().isSuccess) Unit
                socket.cancel()
                if (revoked) withContext(NonCancellable) { client.revoke() }
            }
        }
}
