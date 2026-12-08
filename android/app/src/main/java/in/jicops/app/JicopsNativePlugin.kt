package `in`.jicops.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.SystemClock
import android.view.Surface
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
    private var compassSensorManager: SensorManager? = null
    private var compassSensorListener: SensorEventListener? = null
    private var lastCompassEmitAt = 0L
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

    private fun stopCompassSensor() {
        val manager = compassSensorManager
        val listener = compassSensorListener
        if (manager != null && listener != null) manager.unregisterListener(listener)
        compassSensorListener = null
        compassSensorManager = null
        lastCompassEmitAt = 0L
    }

    @PluginMethod
    fun startCompass(call: PluginCall) {
        stopCompassSensor()
        val manager = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val sensor = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
            ?: manager.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR)
        if (sensor == null) {
            call.resolve(JSObject().put("available", false))
            return
        }

        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                if (event.accuracy == SensorManager.SENSOR_STATUS_UNRELIABLE) return
                val rotationMatrix = FloatArray(9)
                val screenAdjustedMatrix = FloatArray(9)
                SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)

                val displayRotation = activity.windowManager.defaultDisplay.rotation
                val (axisX, axisY) = when (displayRotation) {
                    Surface.ROTATION_90 -> Pair(SensorManager.AXIS_Y, SensorManager.AXIS_MINUS_X)
                    Surface.ROTATION_180 -> Pair(SensorManager.AXIS_MINUS_X, SensorManager.AXIS_MINUS_Y)
                    Surface.ROTATION_270 -> Pair(SensorManager.AXIS_MINUS_Y, SensorManager.AXIS_X)
                    else -> Pair(SensorManager.AXIS_X, SensorManager.AXIS_Y)
                }
                SensorManager.remapCoordinateSystem(rotationMatrix, axisX, axisY, screenAdjustedMatrix)

                val orientation = FloatArray(3)
                SensorManager.getOrientation(screenAdjustedMatrix, orientation)
                val heading = ((Math.toDegrees(orientation[0].toDouble()) + 360.0) % 360.0).toFloat()

                // Keep the bridge near 15 Hz; this is smooth for the map fan.
                val now = SystemClock.elapsedRealtime()
                if (now - lastCompassEmitAt < 66L) return
                lastCompassEmitAt = now
                notifyListeners(
                    "compassHeading",
                    JSObject().put("heading", heading.toDouble()).put("accuracy", event.accuracy),
                )
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }

        compassSensorManager = manager
        compassSensorListener = listener
        val registered = manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
        if (!registered) {
            stopCompassSensor()
            call.resolve(JSObject().put("available", false))
            return
        }
        call.resolve(JSObject().put("available", true))
    }

    @PluginMethod
    fun stopCompass(call: PluginCall) {
        stopCompassSensor()
        call.resolve(JSObject().put("stopped", true))
    }

    override fun handleOnDestroy() {
        stopCompassSensor()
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
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine) requestPermissionForAlias("foregroundLocation", call, "foregroundPermissionCallback")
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

    /** Claim native samples without deleting them; JS must acknowledge after persistence. */
    @PluginMethod
    fun drainLocationSamples(call: PluginCall) {
        val array = JSArray()
        store.claim(call.getInt("limit", 250)!!).forEach { array.put(it) }
        call.resolve(JSObject().put("samples", array))
    }

    @PluginMethod
    fun acknowledgeLocationSamples(call: PluginCall) {
        val source = call.getArray("ids") ?: JSArray()
        val ids = (0 until source.length()).mapNotNull { index ->
            runCatching { source.getString(index) }.getOrNull()?.takeIf { it.isNotBlank() }
        }
        val acknowledged = store.acknowledge(ids)
        call.resolve(JSObject().put("acknowledged", acknowledged))
    }
}
