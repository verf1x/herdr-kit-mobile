package kit

import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyFactory
import java.security.spec.PKCS8EncodedKeySpec

class SessionTest {
    @Test fun invitationChecksOriginAndDiagnosticsOmitPayloads() {
        val link = "https://shop.example/#pair=ABCDEFGHIJKLMNOP"
        assertNull(invitation("https://site.example",link))
        assertEquals("ABCDEFGHIJKLMNOP",invitation("https://shop.example",link))
        assertEquals("relay", Diagnostics(false,2,0,0,0,0,null,null).report().getString("route"))
    }
    @Test fun compatibleWithWebCrypto() {
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        val v = JSONObject(assets.open("vector.json").bufferedReader().use { it.readText() })
        val key = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(decode(v.getString("key"))))
        val session = Session(key, v.getJSONObject("computer"), v.getJSONObject("phone"),
            v.getString("origin"), v.getString("code"))
        assertEquals(v.getString("pin"), session.pin)
        assertEquals(v.getString("proof"), session.seal("proof"))
        assertEquals("hello", session.open(v.getString("message")))
        assertTrue(runCatching { session.open(v.getString("message")) }.isFailure)
        assertTrue(runCatching { session.seal("late") }.isFailure)
    }
}
