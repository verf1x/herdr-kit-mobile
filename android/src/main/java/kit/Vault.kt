package kit

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.room.*
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

@Entity(primaryKeys = ["pc", "name", "part"])
data class Entry(val pc: String, val name: String, val part: Int, val body: ByteArray, val touched: Long, val disposable: Boolean)

data class Size(val name: String, val bytes: Long, val disposable: Boolean)

@Dao
interface Entries {
    @Query("SELECT * FROM Entry WHERE pc=:pc ORDER BY part")
    suspend fun all(pc: String): List<Entry>
    @Query("SELECT * FROM Entry WHERE pc=:pc AND name=:name ORDER BY part")
    suspend fun read(pc: String, name: String): List<Entry>
    @Query("SELECT name, SUM(length(body)) AS bytes, disposable FROM Entry WHERE pc=:pc GROUP BY name ORDER BY MIN(touched)")
    suspend fun sizes(pc: String): List<Size>
    @Insert suspend fun insert(entry: Entry)
    @Query("DELETE FROM Entry WHERE pc=:pc AND name=:name")
    suspend fun remove(pc: String, name: String)
    @Query("DELETE FROM Entry WHERE pc=:pc")
    suspend fun clear(pc: String)
}

@Database(entities = [Entry::class], version = 1, exportSchema = false)
abstract class Vault : RoomDatabase() {
    abstract fun entries(): Entries
}

internal class Box(val pc: String) {
    private val alias = "kit.history.$pc"
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    fun destroy() = store.deleteEntry(alias)
    private fun key(): SecretKey {
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance("AES", "AndroidKeyStore")
        gen.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build())
        return gen.generateKey()
    }

    suspend fun save(dao: Entries, name: String, data: JSONObject, disposable: Boolean) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(name.toByteArray())
        val bytes = cipher.iv + cipher.doFinal(data.toString().toByteArray())
        dao.remove(pc, name)
        // Keep individual rows smaller than a CursorWindow.
        val size = 256 * 1024
        for (start in bytes.indices step size) {
            dao.insert(Entry(pc, name, start / size, bytes.copyOfRange(start, minOf(start + size, bytes.size)),
                System.currentTimeMillis(), disposable))
        }
    }

    suspend fun load(dao: Entries, name: String): JSONObject? {
        val rows = dao.read(pc, name)
        if (rows.isEmpty()) return null
        val bytes = ByteArray(rows.sumOf { it.body.size })
        var offset = 0
        for (row in rows) {
            row.body.copyInto(bytes, offset)
            offset += row.body.size
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(name.toByteArray())
        return JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12)))
    }
}
