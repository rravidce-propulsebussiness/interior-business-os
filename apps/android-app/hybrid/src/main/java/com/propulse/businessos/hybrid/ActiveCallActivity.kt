package com.propulse.businessos.hybrid

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/** Native controls survive navigation and do not depend on a WebView page. */
class ActiveCallActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var status: TextView
    private lateinit var mute: Button
    private lateinit var speaker: Button
    private lateinit var hold: Button
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private val update = object : Runnable {
        override fun run() {
            val state = NativeCallService.snapshot
            if (state.phase == "idle") {
                if (state.message.isNotEmpty()) Toast.makeText(applicationContext, state.message, Toast.LENGTH_SHORT).show()
                finish()
                return
            }
            status.text = when {
                state.held -> "On hold"
                state.message.isNotEmpty() -> state.message
                else -> "Connecting…"
            }
            mute.text = if (state.muted) "Unmute" else "Mute"
            speaker.text = if (state.speaker) "Earpiece" else "Speaker"
            hold.text = if (state.held) "Resume call" else "Hold call"
            hold.isEnabled = state.phase == "connected"
            mute.isEnabled = !state.held
            speaker.isEnabled = !state.held
            main.postDelayed(this, 400)
        }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.rgb(12,33,38))
            setPadding(dp(28), dp(36), dp(28), dp(36))
        }
        fun label(value: String, size: Float) = TextView(this).apply {
            text = value
            textSize = size
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setPadding(0,dp(6),0,dp(10))
            layout.addView(this)
        }
        fun control(value: String, action: String) = Button(this).apply {
            text = value
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(if (action == "native_call_end") Color.rgb(197,47,57) else Color.rgb(32,75,79))
                cornerRadius = dp(25).toFloat()
            }
            setOnClickListener { NativeCallService.command(this@ActiveCallActivity, action) }
            layout.addView(this, LinearLayout.LayoutParams(-1,dp(52)).apply { topMargin = dp(12) })
        }
        label("ProPulse  •  Business OS",15f)
        label("WhatsApp voice call",26f).setTypeface(null, Typeface.BOLD)
        status = label("Connecting…",18f)
        mute = control("Mute","native_call_mute")
        speaker = control("Speaker","native_call_speaker")
        hold = control("Hold call","native_call_hold")
        control("End call","native_call_end")
        setContentView(layout)
    }
    override fun onResume() { super.onResume(); main.post(update) }
    override fun onPause() { main.removeCallbacks(update); super.onPause() }
}
