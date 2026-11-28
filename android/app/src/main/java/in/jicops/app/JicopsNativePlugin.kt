package `in`.jicops.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

@CapacitorPlugin(
    name = "JicopsNative",
    permissions = [
        Permission(alias = "foregroundLocation", strings = [Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION]),
        Permission(alias = "backgroundLocation", strings = [Manifest.permission.ACCESS_BACKGROUND_LOCATION])
    ]
)
class JicopsNativePlugin : Plugin() {
    private val store by lazy { JicopsLocationStore(context) }
    private val preferences by lazy { context.getSharedPreferences("jicops_tracking", Context.MODE_PRIVATE) }
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == "in.jicops.app.LOCATION_SAMPLE") notifyListeners("locationSample", JSObject())
            if (intent?.action == "in.jicops.app.TRACKING_STATE") notifyListeners("trackingStateChanged", JSObject().put("state", intent.getStringExtra("state")))
        }
    }

    override fun load() {
        ContextCompat.registerReceiver(context, receiver, IntentFilter().apply {
            addAction("in.jicops.app.LOCATION_SAMPLE")
            addAction("in.jicops.app.TRACKING_STATE")
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun handleOnDestroy() {
        runCatching { context.unregisterReceiver(receiver) }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) = call.resolve(JSObject().put("backgroundLocation", true).put("bluetoothMesh", false).put("platform", "android").put("limitation", "BLE mesh has not passed the secure protocol and physical-device gate."))

    @PluginMethod
    fun getTrackingStatus(call: PluginCall) {
        val consent = preferences.getBoolean("consent", false)
        val paused = preferences.getBoolean("paused", false)
        call.resolve(JSObject().put("state", if (!consent) "stopped" else if (paused) "paused" else "running").put("profile", preferences.getString("profile", "balanced")).put("queuedSamples", store.count()))
    }

    @PluginMethod
    fun requestTrackingPermissions(call: PluginCall) {
        val foreground = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!foreground) requestPermissionForAlias("foregroundLocation", call, "foregroundPermissionCallback")
        else requestBackgroundIfNeeded(call)
    }

    @PermissionCallback
    private fun foregroundPermissionCallback(call: PluginCall) {
        requestBackgroundIfNeeded(call)
    }

    private fun requestBackgroundIfNeeded(call: PluginCall) {
        val wantsBackground = call.getBoolean("background", false) == true
        val needsBackground = wantsBackground && Build.VERSION.SDK_INT >= 29 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED
        if (needsBackground) requestPermissionForAlias("backgroundLocation", call, "backgroundPermissionCallback")
        else resolvePermissions(call)
    }

    @PermissionCallback
    private fun backgroundPermissionCallback(call: PluginCall) = resolvePermissions(call)

    private fun resolvePermissions(call: PluginCall) {
        val foreground = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val background = Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
        call.resolve(JSObject().put("foreground", foreground).put("background", background))
    }

    @PluginMethod
    fun startTracking(call: PluginCall) {
        val profile = call.getString("profile", "balanced")!!
        ContextCompat.startForegroundService(context, Intent(context, JicopsTrackingService::class.java).setAction(JicopsTrackingService.ACTION_START).putExtra(JicopsTrackingService.EXTRA_PROFILE, profile))
        call.resolve(JSObject().put("state", "running"))
    }

    @PluginMethod fun pauseTracking(call: PluginCall) = serviceAction(call, JicopsTrackingService.ACTION_PAUSE, "paused")
    @PluginMethod fun resumeTracking(call: PluginCall) = serviceAction(call, JicopsTrackingService.ACTION_RESUME, "running")

    @PluginMethod
    fun stopTracking(call: PluginCall) {
        if (call.getBoolean("revoke", false) == true) store.revoke()
        context.startService(Intent(context, JicopsTrackingService::class.java).setAction(JicopsTrackingService.ACTION_STOP))
        call.resolve(JSObject().put("state", "stopped"))
    }

    private fun serviceAction(call: PluginCall, action: String, state: String) {
        context.startService(Intent(context, JicopsTrackingService::class.java).setAction(action))
        call.resolve(JSObject().put("state", state))
    }

    @PluginMethod
    fun drainLocationSamples(call: PluginCall) {
        val array = JSArray()
        store.drain(call.getInt("limit", 250)!!).forEach { array.put(it) }
        call.resolve(JSObject().put("samples", array))
    }
}
