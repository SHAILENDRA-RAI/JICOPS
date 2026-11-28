package `in`.jicops.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.nio.ByteBuffer
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class JicopsLocationStore(context: Context) : SQLiteOpenHelper(context, "jicops_native.db", null, 2) {
    private val keyAlias = "jicops.location.queue.v1"

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE location_samples_secure (
                id TEXT PRIMARY KEY,
                encrypted_payload BLOB NOT NULL,
                captured_at TEXT NOT NULL,
                sequence_no INTEGER NOT NULL
            )
        """.trimIndent())
        db.execSQL("CREATE INDEX location_samples_secure_sequence_idx ON location_samples_secure(sequence_no)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Version 1 was never released and stored coordinates in plaintext. Purge it
        // instead of copying sensitive development data into the secure queue.
        db.execSQL("DROP TABLE IF EXISTS location_samples")
        db.execSQL("DROP TABLE IF EXISTS location_samples_secure")
        onCreate(db)
    }

    fun insert(latitude: Double, longitude: Double, accuracy: Double, capturedAt: String): JSONObject {
        val sequence = System.currentTimeMillis()
        val id = UUID.randomUUID().toString()
        val payload = JSONObject().apply {
            put("id", id); put("latitude", latitude); put("longitude", longitude)
            put("accuracyM", accuracy); put("capturedAt", capturedAt); put("sequence", sequence)
        }
        writableDatabase.insertOrThrow("location_samples_secure", null, ContentValues().apply {
            put("id", id)
            put("encrypted_payload", encrypt(payload.toString().toByteArray(Charsets.UTF_8)))
            put("captured_at", capturedAt)
            put("sequence_no", sequence)
        })
        purgeExpired()
        return payload
    }

    fun drain(limit: Int): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        val ids = mutableListOf<String>()
        writableDatabase.beginTransaction()
        try {
            readableDatabase.query("location_samples_secure", arrayOf("id", "encrypted_payload"), null, null, null, null, "sequence_no ASC", limit.coerceIn(1, 500).toString()).use { cursor ->
                while (cursor.moveToNext()) {
                    val id = cursor.getString(0)
                    runCatching { JSONObject(decrypt(cursor.getBlob(1)).toString(Charsets.UTF_8)) }
                        .onSuccess { result += it; ids += id }
                        .onFailure { ids += id } // Corrupt ciphertext cannot be recovered or uploaded.
                }
            }
            ids.forEach { writableDatabase.delete("location_samples_secure", "id=?", arrayOf(it)) }
            writableDatabase.setTransactionSuccessful()
        } finally {
            writableDatabase.endTransaction()
        }
        return result
    }

    fun count(): Int = readableDatabase.rawQuery("SELECT count(*) FROM location_samples_secure", null).use {
        if (it.moveToFirst()) it.getInt(0) else 0
    }

    fun revoke() {
        writableDatabase.delete("location_samples_secure", null, null)
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (keyStore.containsAlias(keyAlias)) keyStore.deleteEntry(keyAlias)
    }

    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(keyAlias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build())
            generateKey()
        }
    }

    private fun encrypt(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(plain)
        return ByteBuffer.allocate(4 + cipher.iv.size + encrypted.size)
            .putInt(cipher.iv.size).put(cipher.iv).put(encrypted).array()
    }

    private fun decrypt(value: ByteArray): ByteArray {
        val buffer = ByteBuffer.wrap(value)
        val iv = ByteArray(buffer.int).also { buffer.get(it) }
        val encrypted = ByteArray(buffer.remaining()).also { buffer.get(it) }
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            doFinal(encrypted)
        }
    }

    private fun purgeExpired() {
        val cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        writableDatabase.delete("location_samples_secure", "sequence_no < ?", arrayOf(cutoff.toString()))
    }
}
