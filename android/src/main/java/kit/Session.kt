package kit

import android.util.Base64
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.*
import java.security.interfaces.ECPublicKey
import java.security.spec.*
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

internal fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)
internal fun decode(value: String) = Base64.decode(value, Base64.NO_WRAP)
private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
internal fun route(purpose: String, value: String) =
    sha("herdr-kit/$purpose/$value".toByteArray()).joinToString("") { "%02x".format(it) }

private fun hmac(key: ByteArray, bytes: ByteArray) = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key, "HmacSHA256"))
    doFinal(bytes)
}

internal fun phone(key: ECPublicKey): JSONObject {
    fun fixed(n: BigInteger) = (ByteArray(32) + n.toByteArray()).takeLast(32).toByteArray()
    val raw = byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)
    return JSONObject().put("key", encode(raw)).put("nonce", encode(ByteArray(32).also { SecureRandom().nextBytes(it) }))
}

// One instance per socket. Use a single ordered reader and writer.
internal class Session(privateKey: PrivateKey, computer: JSONObject, phone: JSONObject, origin: String, code: String) {
    val pin: String
    private val send: SecretKey
    private val receive: SecretKey
    private var sent = 0L
    private var received = 0L
    private var failed = false

    init {
        require(origin.matches(Regex("https://[a-z0-9.:-]+")))
        require(code.isEmpty() || code.matches(Regex("[A-Z2-7]{16}")))
        for (msg in listOf(computer, phone)) {
            for ((field, size) in listOf("nonce" to 32, "key" to 65)) {
                val value = msg.getString(field)
                val bytes = decode(value)
                require(bytes.size == size && encode(bytes) == value)
            }
        }
        val raw = decode(computer.getString("key"))
        require(raw.first() == 4.toByte())
        val params = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }
        val point = ECPoint(BigInteger(1, raw.copyOfRange(1,33)), BigInteger(1, raw.copyOfRange(33,65)))
        val peer = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, params.getParameterSpec(ECParameterSpec::class.java)))
        val secret = KeyAgreement.getInstance("ECDH").run {
            init(privateKey)
            doPhase(peer,true)
            generateSecret()
        }
        val salt = sha((computer.getString("nonce") + phone.getString("nonce")).toByteArray())
        val prk = hmac(salt, secret)
        // Each HKDF output fits in a single SHA-256 block. Fields use the
        // restricted ASCII alphabets above and Web Crypto's exact JSON encoding.
        fun derive(purpose: String): ByteArray {
            val info = listOf("herdr-kit/mobile/2", origin, computer.getString("key"), phone.getString("key"), code, purpose)
                .joinToString(",", "[", "]") { "\"" + it + "\"" }
            return hmac(prk, info.toByteArray() + byteArrayOf(1))
        }
        send = SecretKeySpec(derive("to computer"), "AES")
        receive = SecretKeySpec(derive("to phone"), "AES")
        pin = ((ByteBuffer.wrap(derive("compare")).int.toLong() and 0xffffffffL) % 1000000).toString().padStart(6,'0')
        secret.fill(0)
        prk.fill(0)
    }

    private fun crypt(mode: Int, key: SecretKey, index: Long, bytes: ByteArray): ByteArray {
        check(!failed && index >= 0)
        failed = true
        val iv = ByteBuffer.allocate(12).putInt(0).putLong(index).array()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(mode, key, GCMParameterSpec(128, iv))
        return cipher.doFinal(bytes).also { failed = false }
    }

    @Synchronized fun seal(text: String) = encode(crypt(Cipher.ENCRYPT_MODE, send, sent++, text.toByteArray()))
    @Synchronized fun open(frame: String) = String(crypt(Cipher.DECRYPT_MODE, receive, received++, decode(frame)), Charsets.UTF_8)
}
