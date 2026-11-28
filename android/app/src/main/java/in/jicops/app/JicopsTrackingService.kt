package `in`.jicops.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.os.IBinder
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import java.time.Instant

class JicopsTrackingService : Service() {
    companion object {
        const val ACTION_START = "in.jicops.app.tracking.START"
        const val ACTION_PAUSE = "in.jicops.app.tracking.PAUSE"
        const val ACTION_RESUME = "in.jicops.app.tracking.RESUME"
        const val ACTION_STOP = "in.jicops.app.tracking.STOP"
        const val EXTRA_PROFILE = "profile"
        const val CHANNEL = "jicops_tracking"
        const val NOTIFICATION_ID = 7301
    }

    private val client by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private val store by lazy { JicopsLocationStore(this) }
    private val preferences by lazy { getSharedPreferences("jicops_tracking", MODE_PRIVATE) }
    private var paused = false
    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            if (paused) return
            result.lastLocation?.let { location ->
                if (location.latitude !in -90.0..90.0 || location.longitude !in -180.0..180.0) return
                store.insert(location.latitude, location.longitude, location.accuracy.toDouble(), Instant.ofEpochMilli(location.time).toString())
                sendBroadcast(Intent("in.jicops.app.LOCATION_SAMPLE").setPackage(packageName))
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "JICOPS location sharing", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Visible while you explicitly share your location in the background"
            setShowBadge(false)
        })
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PAUSE -> pause()
            ACTION_RESUME -> start(intent.getStringExtra(EXTRA_PROFILE) ?: preferences.getString("profile", "balanced")!!)
            ACTION_STOP -> stop()
            else -> start(intent?.getStringExtra(EXTRA_PROFILE) ?: "balanced")
        }
        return if (preferences.getBoolean("consent", false)) START_STICKY else START_NOT_STICKY
    }

    private fun start(profile: String) {
        if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            stopSelf()
            return
        }
        preferences.edit().putBoolean("consent", true).putBoolean("paused", false).putString("profile", profile).apply()
        paused = false
        startForeground(NOTIFICATION_ID, notification("Background tracking active"))
        client.removeLocationUpdates(callback)
        client.requestLocationUpdates(request(profile), callback, mainLooper)
        broadcastState("running")
    }

    private fun request(profile: String): LocationRequest {
        val (interval, distance, priority) = when (profile) {
            "battery" -> Triple(120_000L, 100f, Priority.PRIORITY_BALANCED_POWER_ACCURACY)
            "active" -> Triple(15_000L, 10f, Priority.PRIORITY_HIGH_ACCURACY)
            else -> Triple(30_000L, 20f, Priority.PRIORITY_HIGH_ACCURACY)
        }
        return LocationRequest.Builder(priority, interval).setMinUpdateIntervalMillis(interval / 2).setMinUpdateDistanceMeters(distance).setMaxUpdateDelayMillis(interval * 2).build()
    }

    private fun pause() {
        paused = true
        preferences.edit().putBoolean("paused", true).apply()
        client.removeLocationUpdates(callback)
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification("Tracking paused"))
        broadcastState("paused")
    }

    private fun stop() {
        preferences.edit().putBoolean("consent", false).putBoolean("paused", false).apply()
        client.removeLocationUpdates(callback)
        broadcastState("stopped")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun notification(text: String) = NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_mylocation)
        .setContentTitle("JICOPS location sharing")
        .setContentText(text)
        .setOngoing(true)
        .setContentIntent(PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        .addAction(0, if (paused) "Resume" else "Pause", serviceAction(Intent(this, JicopsTrackingService::class.java).setAction(if (paused) ACTION_RESUME else ACTION_PAUSE), 2))
        .addAction(0, "Stop", serviceAction(Intent(this, JicopsTrackingService::class.java).setAction(ACTION_STOP), 3))
        .build()

    private fun serviceAction(intent: Intent, code: Int) = PendingIntent.getService(this, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun broadcastState(state: String) {
        sendBroadcast(Intent("in.jicops.app.TRACKING_STATE").setPackage(packageName).putExtra("state", state))
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
