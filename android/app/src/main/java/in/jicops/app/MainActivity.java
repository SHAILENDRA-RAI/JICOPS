package in.jicops.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(JicopsNativePlugin.class);
        registerPlugin(JicopsMeshPlugin.class);
        super.onCreate(savedInstanceState);

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;

        // v2 is intentional: Android keeps notification-channel sound settings
        // after creation. Existing installations may already have the older
        // jicops_emergencies channel, whose sound configuration cannot be
        // changed programmatically.
        NotificationChannel emergencyChannel = new NotificationChannel(
            "jicops_emergencies_v2",
            "JICOPS SOS emergency alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        emergencyChannel.setDescription("Urgent alerts when an authorised JICOPS crew member sends SOS.");
        emergencyChannel.enableVibration(true);
        emergencyChannel.setVibrationPattern(new long[] { 0, 550, 220, 550, 220, 900 });
        Uri alarmSound = Uri.parse("android.resource://" + getPackageName() + "/raw/jicops_sos_alarm");
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        emergencyChannel.setSound(alarmSound, audioAttributes);
        manager.createNotificationChannel(emergencyChannel);

        NotificationChannel missionChannel = new NotificationChannel(
            "jicops_mission",
            "JICOPS mission updates",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        manager.createNotificationChannel(missionChannel);
    }
}
