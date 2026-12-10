package com.liveit.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AES/GCM storage backed by the Android Keystore for the device ingest token.
 *
 * The token is a real credential: whoever holds it can write usage data for
 * the signed-in account. Plain SharedPreferences kept it readable from a
 * rooted device, an ADB backup or anything that could read the prefs file.
 * [writeIngestToken] encrypts it with a non-exportable Keystore key and
 * [readIngestToken] migrates a legacy plaintext value on first use.
 */
object SecurePrefs {
    private const val ALIAS = "liveit_ingest_token"
    private const val SECURE_FILE = "liveit_secure"
    private const val SECURE_KEY = "ingest_token"
    private const val LEGACY_FILE = "liveit_prefs"
    private const val LEGACY_KEY = "ingest_token"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val TAG_BITS = 128

    fun readIngestToken(context: Context): String {
        val stored = store(context).getString(SECURE_KEY, null)
        if (!stored.isNullOrBlank()) {
            val plain = decrypt(stored)
            if (plain != null) return plain
            // A Keystore reset (restore, some OEM lock-screen changes) makes
            // the ciphertext unusable. Drop it so the user can re-pair.
            store(context).edit().remove(SECURE_KEY).apply()
        }
        val legacy = legacyStore(context)
            .getString(LEGACY_KEY, "")
            ?.trim()
            .orEmpty()
        if (legacy.isNotEmpty()) {
            writeIngestToken(context, legacy)
            legacyStore(context).edit().remove(LEGACY_KEY).apply()
        }
        return legacy
    }

    fun writeIngestToken(context: Context, token: String) {
        val value = token.trim()
        if (value.isEmpty()) {
            store(context).edit().remove(SECURE_KEY).apply()
            return
        }
        val encrypted = encrypt(value) ?: return
        store(context).edit().putString(SECURE_KEY, encrypted).apply()
    }

    private fun store(context: Context) =
        context.applicationContext.getSharedPreferences(SECURE_FILE, Context.MODE_PRIVATE)

    private fun legacyStore(context: Context) =
        context.applicationContext.getSharedPreferences(LEGACY_FILE, Context.MODE_PRIVATE)

    private fun encrypt(value: String): String? = try {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val body = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        Base64.encodeToString(cipher.iv, Base64.NO_WRAP) +
            ":" +
            Base64.encodeToString(body, Base64.NO_WRAP)
    } catch (_: Exception) {
        null
    }

    private fun decrypt(value: String): String? = try {
        val parts = value.split(":", limit = 2)
        if (parts.size != 2) {
            null
        } else {
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val body = Base64.decode(parts[1], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(body), Charsets.UTF_8)
        }
    } catch (_: Exception) {
        null
    }

    private fun secretKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return existing.secretKey

        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore",
        )
        generator.init(
            KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }
}
