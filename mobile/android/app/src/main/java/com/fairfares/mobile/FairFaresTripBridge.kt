package com.fairfares.mobile

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class FairFaresTripBridge(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "FairFaresTripBridge"

  @ReactMethod
  fun sync(id: String, stage: String, minutes: Double, expires: Double) {
    TripAlert.sync(context.applicationContext, id, stage, minutes.toInt(), expires.toLong())
  }
}

internal object TripAlert {
  private const val ID = 70431
  private const val CHANNEL = "carpool-v2"
  private val handler = Handler(Looper.getMainLooper())
  private var expiry: Runnable? = null

  fun sync(context: Context, id: String, stage: String, minutes: Int, expires: Long) {
    if (Looper.myLooper() != Looper.getMainLooper()) {
      handler.post { sync(context, id, stage, minutes, expires) }
      return
    }
    val manager = context.getSystemService(NotificationManager::class.java)
    expiry?.let { handler.removeCallbacks(it) }
    expiry = null
    val prefs = context.getSharedPreferences("activeTrip", Context.MODE_PRIVATE)
    if (id.isBlank()) {
      prefs.edit().clear().apply()
      manager.cancel(ID)
      return
    }
    if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(CHANNEL) == null) return
    prefs.edit().putString("id", id).apply()
    val remaining = expires - System.currentTimeMillis()
    val eta = minutes > 0 && remaining > 0
    val open = PendingIntent.getActivity(context, ID,
      Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val te = stage.any { it.code in 0x0C00..0x0C7F }
    val detail = if (te) {
      if (eta) "ఇంకా సుమారు $minutes నిమిషాలు" else "రైడ్ వివరాలకు FairFares తెరవండి"
    } else if (eta) "Estimated arrival in $minutes min" else "Open FairFares for trip details"
    val builder = Notification.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.notification_fairfares_road)
      .setContentTitle(stage)
      .setContentText(detail)
      .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
      .setShowWhen(false).setTimeoutAfter(if (eta) remaining else 30 * 60_000L)
    if (Build.VERSION.SDK_INT >= 36 && manager.canPostPromotedNotifications()) {
      // Android 36.0 lacks the named constant introduced in 36.1.
      builder.extras.putBoolean("android.requestPromotedOngoing", true)
      builder.setShortCriticalText(if (te) { if (eta) "$minutes ని." else "రైడ్" } else if (eta) "${minutes}m" else if (stage.startsWith("Arrived")) "Here" else "Ride")
    }
    try {
      manager.notify(ID, builder.build())
    } catch (_: SecurityException) {
      return // Notifications were disabled while posting.
    }
    if (eta) {
      val task = Runnable { sync(context, id, stage, 0, 0) }
      expiry = task
      handler.postDelayed(task, (remaining - 500).coerceAtLeast(0))
    }
  }

  // Only update an activity already opened by this installation. A late
  // data message must never resurrect a completed ride or a signed-out user.
  fun receive(context: Context, payload: JSONObject) {
    handler.post {
      val prefs = context.getSharedPreferences("activeTrip", Context.MODE_PRIVATE)
      val id = payload.optString("rideId")
      if (id.isBlank() || prefs.getString("id", null) != id) return@post
      val stamp = payload.optLong("sentAt")
      if (stamp <= prefs.getLong("lastPush", 0)) return@post
      val stage = payload.optString("stage")
      if (payload.optBoolean("ended")) {
        sync(context, "", "", 0, 0)
        return@post
      }
      if (stage.isBlank() || System.currentTimeMillis() - stamp > 90000) return@post
      prefs.edit().putLong("lastPush", stamp).apply()
      sync(context, id, stage, payload.optInt("etaMinutes"), payload.optLong("expires"))
    }
  }

  fun finish(context: Context, id: String) {
    handler.post {
      if (context.getSharedPreferences("activeTrip", Context.MODE_PRIVATE).getString("id", null) == id)
        sync(context, "", "", 0, 0)
    }
  }
}
