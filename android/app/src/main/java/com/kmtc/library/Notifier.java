package com.kmtc.library;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/** Polls /api/notifications and shows a system notification for each new admin announcement. */
public class Notifier {
    static final String API = "https://www.kmtclibrary.com/api/notifications";
    static final String CHANNEL = "announcements";
    static final int JOB_ID = 4201;

    /** Fetch latest announcements and notify for anything newer than the last one seen. */
    public static void check(Context ctx) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(API).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            JSONArray list = new JSONObject(sb.toString()).optJSONArray("notifications");
            if (list == null || list.length() == 0) return;

            SharedPreferences sp = ctx.getSharedPreferences("notif", Context.MODE_PRIVATE);
            String last = sp.getString("lastSentAt", null);
            String newest = last;
            int shown = 0;
            // list is newest-first; first run only records the newest (no flood of old items)
            for (int i = list.length() - 1; i >= 0; i--) {
                JSONObject n = list.getJSONObject(i);
                String at = n.optString("sentAt", "");
                if (newest == null || at.compareTo(newest) > 0) newest = at;
                if (last != null && at.compareTo(last) > 0 && shown < 5) {
                    show(ctx, n.optString("title", "KMTC Library"), n.optString("message", ""), n.optString("_id", at).hashCode());
                    shown++;
                }
            }
            if (newest != null) sp.edit().putString("lastSentAt", newest).apply();
        } catch (Exception ignored) {
        }
    }

    static void show(Context ctx, String title, String body, int id) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Announcements", NotificationManager.IMPORTANCE_HIGH));
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();
        nm.notify(id, n);
    }

    /** Background check every ~15 min (Android minimum), survives reboot and app updates. */
    public static void schedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js.getPendingJob(JOB_ID) != null) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, PollJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build());
    }
}
