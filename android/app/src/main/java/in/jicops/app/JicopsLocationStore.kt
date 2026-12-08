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

/**
 * Encrypted native GPS spool. Samples are leased to JavaScript and deleted only
 * after JavaScript confirms that each sample is durably present in the app's
 * cross-platform offline queue. This makes the bridge at-least-once rather than
 * destructive at-read-time.
 */
class JicopsLocationStore(context: Context) : SQLiteOpenHelper(context, "jicops_native.db", null, 3) {
    private val keyAlias = "jicops.location.queue.v1"

    companion object {
        private const val SAMPLE_LEASE_MS = 5L * 60L * 1000L
        private const val SAMPLE_RETENTION_MS = 24L * 60L * 60L * 1000L
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE IF NOT EXISTS location_samples_secure (
                id TEXT PRIMARY KEY,
                encrypted_payload BLOB NOT NULL,
                captured_at TEXT NOT NULL,
                sequence_no INTEGER NOT NULL,
                delivery_state TEXT NOT NULL DEFAULT 'pending',
                lease_until INTEGER NOT NULL DEFAULT 0
            )
        """.trimIndent())
        db.execSQL("CREATE INDEX IF NOT EXISTS location_samples_secure_sequence_idx ON location_samples_secure(sequence_no, id)")
        db.execSQL("CREATE INDEX IF NOT EXISTS location_samples_secure_delivery_idx ON location_samples_secure(delivery_state, lease_until, sequence_no)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            // Version 1 was never released and stored coordinates in plaintext.
            // Purge development-era rows rather than migrate sensitive data.
            db.execSQL("DROP TABLE IF EXISTS location_samples")
            db.execSQL("DROP TABLE IF EXISTS location_samples_secure")
            onCreate(db)
            return
        }

        if (oldVersion < 3) {
            // Preserve version-2 encrypted samples while adding the lease state.
            if (!hasColumn(db, "location_samples_secure", "delivery_state")) {
                db.execSQL("ALTER TABLE location_samples_secure ADD COLUMN delivery_state TEXT NOT NULL DEFAULT 'pending'")
            }
            if (!hasColumn(db, "location_samples_secure", "lease_until")) {
                db.execSQL("ALTER TABLE location_samples_secure ADD COLUMN lease_until INTEGER NOT NULL DEFAULT 0")
            }
            db.execSQL("CREATE INDEX IF NOT EXISTS location_samples_secure_delivery_idx ON location_samples_secure(delivery_state, lease_until, sequence_no)")
        }
    }

    private fun hasColumn(db: SQLiteDatabase, table: String, column: String): Boolean {
        db.rawQuery("PRAGMA table_info($table)", null).use { cursor ->
            val nameIndex = cursor.getColumnIndex("name")
            while (cursor.moveToNext()) {
                if (nameIndex >= 0 && cursor.getString(nameIndex) == column) return true
            }
        }
        return false
    }

    fun insert(latitude: Double, longitude: Double, accuracy: Double, capturedAt: String): JSONObject {
        val sequence = System.currentTimeMillis()
        val id = UUID.randomUUID().toString()
        val payload = JSONObject().apply {
            put("id", id)
            put("latitude", latitude)
            put("longitude", longitude)
            put("accuracyM", accuracy)
            put("capturedAt", capturedAt)
            put("sequence", sequence)
        }
        writableDatabase.insertOrThrow("location_samples_secure", null, ContentValues().apply {
            put("id", id)
            put("encrypted_payload", encrypt(payload.toString().toByteArray(Charsets.UTF_8)))
            put("captured_at", capturedAt)
            put("sequence_no", sequence)
            put("delivery_state", "pending")
            put("lease_until", 0L)
        })
        purgeExpired()
        return payload
    }

    /**
     * Claim samples for JavaScript. Claimed samples remain in SQLite for five
     * minutes; unacknowledged claims automatically become available again.
     */
    fun claim(limit: Int): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        val db = writableDatabase
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
            db.update(
                "location_samples_secure",
                ContentValues().apply {
                    put("delivery_state", "pending")
                    put("lease_until", 0L)
                },
                "delivery_state = ? AND lease_until <= ?",
                arrayOf("leased", now.toString()),
            )

            val pending = mutableListOf<Pair<String, ByteArray>>()
            db.query(
                "location_samples_secure",
                arrayOf("id", "encrypted_payload"),
                "delivery_state = ?",
                arrayOf("pending"),
                null,
                null,
                "sequence_no ASC, id ASC",
                limit.coerceIn(1, 500).toString(),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    pending.add(Pair(cursor.getString(0), cursor.getBlob(1)))
                }
            }

            // Close the read cursor before updating the same table.
            pending.forEach { (id, ciphertext) ->
                val decoded = runCatching {
                    JSONObject(decrypt(ciphertext).toString(Charsets.UTF_8))
                }.getOrNull()

                if (decoded != null) {
                    db.update(
                        "location_samples_secure",
                        ContentValues().apply {
                            put("delivery_state", "leased")
                            put("lease_until", now + SAMPLE_LEASE_MS)
                        },
                        "id = ?",
                        arrayOf(id),
                    )
                    result += decoded
                } else {
                    // An AES-GCM authentication failure cannot be repaired.
                    // Remove only the corrupt row; valid unacknowledged rows stay durable.
                    db.delete("location_samples_secure", "id = ?", arrayOf(id))
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return result
    }

    /** Delete only samples that the JavaScript offline queue has persisted. */
    fun acknowledge(ids: List<String>): Int {
        if (ids.isEmpty()) return 0
        val db = writableDatabase
        var deleted = 0
        db.beginTransaction()
        try {
            ids.distinct().forEach { id ->
                deleted += db.delete("location_samples_secure", "id = ? AND delivery_state = 'leased'", arrayOf(id))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return deleted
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
        val ivLength = buffer.int
        require(ivLength in 12..16 && ivLength <= buffer.remaining()) { "Invalid encrypted sample IV" }
        val iv = ByteArray(ivLength).also { buffer.get(it) }
        val encrypted = ByteArray(buffer.remaining()).also { buffer.get(it) }
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            doFinal(encrypted)
        }
    }

    private fun purgeExpired() {
        val cutoff = System.currentTimeMillis() - SAMPLE_RETENTION_MS
        writableDatabase.delete("location_samples_secure", "sequence_no < ?", arrayOf(cutoff.toString()))
    }
}
