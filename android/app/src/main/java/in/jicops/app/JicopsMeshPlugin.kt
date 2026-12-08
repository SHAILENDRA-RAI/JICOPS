package `in`.jicops.app

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.KeyAgreement
import java.util.UUID

@CapacitorPlugin(
    name = "JicopsMesh",
    permissions = [
        Permission(alias = "bluetoothScan", strings = [Manifest.permission.BLUETOOTH_SCAN]),
        Permission(alias = "bluetoothConnect", strings = [Manifest.permission.BLUETOOTH_CONNECT]),
        Permission(alias = "bluetoothAdvertise", strings = [Manifest.permission.BLUETOOTH_ADVERTISE]),
        Permission(alias = "legacyLocation", strings = [Manifest.permission.ACCESS_FINE_LOCATION]),
    ],
)
class JicopsMeshPlugin : Plugin() {
    private val prefs by lazy { context.getSharedPreferences("jicops_mesh", Context.MODE_PRIVATE) }
    private var manager: BleMeshManager? = null

    override fun load() {
        manager = BleMeshManager(context,
            onState = { state -> notifyListeners("meshStateChanged", JSObject().put("state", state)) },
            onEnvelope = { envelope, peer, hopCount -> notifyListeners("meshMessageReceived", JSObject().put("envelope", envelope).put("receivedAt", java.time.Instant.now().toString()).put("peerFingerprint", peer).put("hopCount", hopCount)) },
        )
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val ble = manager?.isAvailable() == true
        val secure = prefs.getBoolean("consent", false) && prefs.getBoolean("securityReady", false) &&
            (prefs.getString("certificateExpiresAt", "")?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() > System.currentTimeMillis() }.getOrDefault(false) } == true)
        val runtimePermissions = if (Build.VERSION.SDK_INT >= 31) hasAndroidPermission(Manifest.permission.BLUETOOTH_SCAN) && hasAndroidPermission(Manifest.permission.BLUETOOTH_CONNECT) && hasAndroidPermission(Manifest.permission.BLUETOOTH_ADVERTISE) else hasAndroidPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        val supported = ble && secure && Build.VERSION.SDK_INT >= 31
        call.resolve(JSObject()
            .put("supported", supported).put("canAdvertise", ble && runtimePermissions).put("canScan", ble && runtimePermissions)
            .put("canBackground", false).put("platform", "android")
            .put("limitation", when {
                !ble -> "Bluetooth LE is unavailable or switched off."
                Build.VERSION.SDK_INT < 31 -> "Native mesh key agreement requires Android 12 or later in this build."
                !runtimePermissions -> "Bluetooth scan, connect and advertise permissions must be granted before scanning."
                !secure -> "Mesh remains gated until the member explicitly opts in and a valid server certificate is installed."
                else -> "BLE transport is available; delivery still requires peer acknowledgement."
            }))
    }

    // This intentionally overrides Capacitor's generic requestPermissions bridge method
    // because JICOPS returns the { granted, missing } shape expected by its JS wrapper.
    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= 31) {
            when {
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_SCAN) -> requestPermissionForAlias("bluetoothScan", call, "scanGranted")
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_CONNECT) -> requestPermissionForAlias("bluetoothConnect", call, "connectGranted")
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_ADVERTISE) -> requestPermissionForAlias("bluetoothAdvertise", call, "advertiseGranted")
                else -> call.resolve(JSObject().put("granted", true).put("missing", JSArray()))
            }
        } else if (!hasAndroidPermission(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestPermissionForAlias("legacyLocation", call, "legacyGranted")
        } else {
            call.resolve(JSObject().put("granted", true).put("missing", JSArray()))
        }
    }

    @PermissionCallback private fun scanGranted(call: PluginCall) = continuePermissions(call)
    @PermissionCallback private fun connectGranted(call: PluginCall) = continuePermissions(call)
    @PermissionCallback private fun advertiseGranted(call: PluginCall) = continuePermissions(call)
    @PermissionCallback private fun legacyGranted(call: PluginCall) = continuePermissions(call)

    private fun continuePermissions(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= 31) {
            when {
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_SCAN) -> requestPermissionForAlias("bluetoothScan", call, "scanGranted")
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_CONNECT) -> requestPermissionForAlias("bluetoothConnect", call, "connectGranted")
                !hasAndroidPermission(Manifest.permission.BLUETOOTH_ADVERTISE) -> requestPermissionForAlias("bluetoothAdvertise", call, "advertiseGranted")
                else -> call.resolve(JSObject().put("granted", true).put("missing", JSArray()))
            }
        } else if (hasAndroidPermission(Manifest.permission.ACCESS_FINE_LOCATION)) call.resolve(JSObject().put("granted", true).put("missing", JSArray())) else call.resolve(JSObject().put("granted", false).put("missing", JSArray().put("ACCESS_FINE_LOCATION")))
    }

    private fun hasAndroidPermission(permission: String): Boolean = Build.VERSION.SDK_INT < 23 || ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    @PluginMethod
    fun configure(call: PluginCall) {
        val consent = call.getBoolean("consent", false) == true
        val securityReady = call.getBoolean("securityReady", false) == true
        if (securityReady && (!consent || call.getString("deviceFingerprint").isNullOrBlank() || call.getString("certificateExpiresAt").isNullOrBlank())) {
            call.reject("A valid explicit opt-in, device fingerprint and certificate expiry are required")
            return
        }
        prefs.edit().putBoolean("consent", consent).putBoolean("securityReady", securityReady)
            .putString("deviceFingerprint", call.getString("deviceFingerprint", ""))
            .putString("certificateExpiresAt", call.getString("certificateExpiresAt", "")).apply()
        if (!consent || !securityReady) manager?.stop()
        call.resolve(JSObject().put("configured", true))
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val secure = prefs.getBoolean("consent", false) && prefs.getBoolean("securityReady", false)
        if (!secure) { call.resolve(JSObject().put("state", "unavailable")); return }
        try { manager?.start(); call.resolve(JSObject().put("state", "discovering")) }
        catch (error: Exception) { call.reject(error.message ?: "BLE start failed", error) }
    }

    @PluginMethod fun stop(call: PluginCall) { manager?.stop(); call.resolve(JSObject().put("state", "stopped")) }

    @PluginMethod
    fun send(call: PluginCall) {
        val envelope = call.getObject("envelope")
        if (envelope == null) { call.reject("envelope is required"); return }
        if (!prefs.getBoolean("consent", false) || !prefs.getBoolean("securityReady", false)) { call.reject("Mesh is not securely provisioned"); return }
        val accepted = manager?.send(org.json.JSONObject(envelope.toString()), call.getInt("hopCount", 0) ?: 0, call.getString("excludePeerFingerprint")) == true
        call.resolve(JSObject().put("acceptedByNearbyPeer", accepted))
    }

    @PluginMethod
    fun getPeers(call: PluginCall) {
        val rows = JSArray()
        manager?.getPeers()?.forEach { peer -> rows.put(JSObject().put("fingerprint", "nearby-${peer.id.takeLast(5)}").put("verified", false).put("lastSeenAt", java.time.Instant.ofEpochMilli(peer.lastSeenAt).toString()).put("rssi", peer.rssi)) }
        call.resolve(JSObject().put("peers", rows))
    }

    @PluginMethod
    fun getIdentity(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 31) { call.reject("Android 12 or later is required for Keystore ECDH in this build"); return }
        try {
            val signing = getOrCreateKeyPair("jicops.mesh.sign.v1", KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
            val agreement = getOrCreateKeyPair("jicops.mesh.agree.v1", KeyProperties.PURPOSE_AGREE_KEY)
            val signingRaw = (signing.public as ECPublicKey).toRawPoint()
            val agreementRaw = (agreement.public as ECPublicKey).toRawPoint()
            val deviceId = prefs.getString("deviceId", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("deviceId", it).apply() }
            call.resolve(JSObject().put("deviceId", deviceId).put("signingPublicKey", b64(signingRaw)).put("agreementPublicKey", b64(agreementRaw)))
        } catch (error: Exception) { call.reject("Could not create Android Keystore mesh identity", error) }
    }

    @PluginMethod
    fun signBytes(call: PluginCall) {
        try {
            val data = unb64(call.getString("data") ?: throw IllegalArgumentException("data is required"))
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val privateKey = store.getKey("jicops.mesh.sign.v1", null) as java.security.PrivateKey
            val signer = Signature.getInstance("SHA256withECDSA")
            signer.initSign(privateKey); signer.update(data)
            call.resolve(JSObject().put("signature", b64(derToRaw(signer.sign()))))
        } catch (error: Exception) { call.reject("Mesh signing failed", error) }
    }

    @PluginMethod
    fun deriveSharedSecret(call: PluginCall) {
        try {
            if (Build.VERSION.SDK_INT < 31) throw IllegalStateException("Android 12 or later is required for Keystore ECDH")
            val raw = unb64(call.getString("peerPublicKey") ?: throw IllegalArgumentException("peerPublicKey is required"))
            require(raw.size == 65 && raw[0] == 4.toByte()) { "Invalid P-256 peer public key" }
            val x509 = HEX_PREFIX + raw
            val peer = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(x509))
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val privateKey = store.getKey("jicops.mesh.agree.v1", null) as java.security.PrivateKey
            val agreement = KeyAgreement.getInstance("ECDH")
            agreement.init(privateKey); agreement.doPhase(peer, true)
            call.resolve(JSObject().put("sharedSecret", b64(agreement.generateSecret())))
        } catch (error: Exception) { call.reject("Mesh ECDH failed", error) }
    }

    private fun getOrCreateKeyPair(alias: String, purposes: Int): KeyPair {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (store.containsAlias(alias)) return KeyPair(store.getCertificate(alias).publicKey, store.getKey(alias, null) as java.security.PrivateKey)
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        val builder = KeyGenParameterSpec.Builder(alias, purposes).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1")).setUserAuthenticationRequired(false)
        if ((purposes and KeyProperties.PURPOSE_AGREE_KEY) == 0) builder.setDigests(KeyProperties.DIGEST_SHA256)
        generator.initialize(builder.build())
        return generator.generateKeyPair()
    }

    private fun ECPublicKey.toRawPoint(): ByteArray = byteArrayOf(4) + fixed32(w.affineX) + fixed32(w.affineY)
    private fun fixed32(value: BigInteger): ByteArray {
        val raw = value.toByteArray().let { if (it.size > 32) it.copyOfRange(it.size - 32, it.size) else it }
        return ByteArray(32 - raw.size) + raw
    }
    private fun b64(bytes: ByteArray) = android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)
    private fun unb64(value: String) = android.util.Base64.decode(value, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)

    private fun derToRaw(der: ByteArray): ByteArray {
        var i = 3
        require(der.isNotEmpty() && der[0] == 0x30.toByte()) { "Invalid ECDSA signature" }
        if ((der[1].toInt() and 0x80) != 0) i = 4
        require(der[i++] == 0x02.toByte())
        val rLen = der[i++].toInt() and 0xff
        val r = der.copyOfRange(i, i + rLen); i += rLen
        require(der[i++] == 0x02.toByte())
        val sLen = der[i++].toInt() and 0xff
        val s = der.copyOfRange(i, i + sLen)
        fun normalize(v: ByteArray): ByteArray { val stripped = v.dropWhile { it == 0.toByte() }.toByteArray(); return ByteArray(32 - stripped.size) + stripped }
        return normalize(r) + normalize(s)
    }

    companion object {
        private fun hexToBytes(value: String): ByteArray = ByteArray(value.length / 2) { i ->
            value.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        private val HEX_PREFIX = hexToBytes("3059301306072A8648CE3D020106082A8648CE3D030107034200")
    }

    override fun handleOnDestroy() { manager?.stop(); manager = null; super.handleOnDestroy() }
}
