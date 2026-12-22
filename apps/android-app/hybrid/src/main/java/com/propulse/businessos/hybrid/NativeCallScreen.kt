package com.propulse.businessos.hybrid

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView

/** One consistent incoming/ringing/active surface, with no WebView dependency. */
internal class NativeCallScreen(context: Context, onBack: () -> Unit) : FrameLayout(context) {
    private val ink = Color.rgb(11, 23, 29)
    private val tray = Color.rgb(19, 32, 38)
    private val secondary = Color.rgb(166, 180, 185)
    private val name = label(27f, Color.WHITE).apply { setTypeface(null, Typeface.BOLD); maxLines = 2 }
    private val status = label(17f, secondary)
    private val detail = label(15f, secondary).apply { maxLines = 4 }
    private val buttons = LinearLayout(context).apply { gravity = Gravity.CENTER; orientation = LinearLayout.HORIZONTAL }
    private val action = Button(context).apply {
        isAllCaps = false; setTextColor(Color.WHITE); textSize = 15f
        background = rounded(Color.rgb(35, 64, 65), 24)
        visibility = View.GONE
    }
    private val mute = control("Mute", "mute")
    private val speaker = control("Speaker", "speaker")
    private val end = control("End call", "end", Color.rgb(236, 0, 62))
    private val answer = control("Answer", "phone", Color.rgb(21, 165, 112))
    private var incoming = false

    init {
        setBackgroundColor(ink)
        setOnApplyWindowInsetsListener { view, insets ->
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(20), dp(24), dp(24))
        }
        addView(content, LayoutParams(-1, -1))
        val header = FrameLayout(context)
        val identity = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setPadding(dp(40), dp(4), dp(40), 0)
            addView(name, LinearLayout.LayoutParams(-1, -2))
            addView(status, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(7) })
        }
        header.addView(identity, LayoutParams(-1, -2))
        val back = ImageButton(context).apply {
            contentDescription = "Back to Business OS"
            setImageDrawable(CallControlIcon("back", Color.WHITE))
            setPadding(dp(13), dp(13), dp(13), dp(13))
            background = rounded(tray, 28)
            setOnClickListener { onBack() }
        }
        header.addView(back, LayoutParams(dp(46), dp(46), Gravity.START or Gravity.TOP))
        content.addView(header, LinearLayout.LayoutParams(-1, -2))
        val center = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
        }
        val avatar = object : View(context) {
            private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            override fun onDraw(canvas: Canvas) {
                val side = minOf(width, height).toFloat()
                val x = width / 2f; val y = height / 2f
                paint.color = Color.rgb(245, 222, 207)
                canvas.drawCircle(x, y, side / 2, paint)
                paint.color = Color.rgb(128, 83, 49)
                canvas.drawCircle(x, y - side * .09f, side * .078f, paint)
                canvas.drawRoundRect(RectF(x - side * .155f, y + side * .015f,
                    x + side * .155f, y + side * .16f), side * .055f, side * .055f, paint)
            }
        }.apply { contentDescription = "Caller avatar"; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }
        val avatarSize = minOf(resources.displayMetrics.widthPixels * .52f,
            resources.displayMetrics.heightPixels * .30f).toInt().coerceIn(dp(112), dp(220))
        center.addView(avatar, LinearLayout.LayoutParams(avatarSize, avatarSize))
        center.addView(detail, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(28) })
        content.addView(center, LinearLayout.LayoutParams(-1, 0, 1f))
        // Keep actions outside the flexible avatar area on short displays.
        action.setPadding(dp(16), 0, dp(16), 0)
        content.addView(action, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
        val channel = label(12f, secondary).apply { text = "WhatsApp voice call · Business OS" }
        content.addView(channel, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(18) })
        buttons.setPadding(dp(10), dp(16), dp(10), dp(12))
        buttons.background = rounded(tray, 38)
        content.addView(buttons, LinearLayout.LayoutParams(-1, -2))
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(radius).toFloat()
    }
    private fun label(size: Float, color: Int) = TextView(context).apply {
        textSize = size; gravity = Gravity.CENTER; setTextColor(color)
        setPadding(dp(2), 0, dp(2), 0)
    }
    private fun control(title: String, icon: String, color: Int = Color.rgb(36, 50, 57)): Pair<LinearLayout, ImageButton> {
        val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val button = ImageButton(context).apply {
            contentDescription = title
            setImageDrawable(CallControlIcon(icon, Color.WHITE))
            setPadding(dp(18), dp(18), dp(18), dp(18))
            background = rounded(color, 32)
        }
        column.addView(button, LinearLayout.LayoutParams(dp(62), dp(62)))
        column.addView(label(12f, secondary).apply { text = title },
            LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        return column to button
    }

    fun identity(caller: String, state: String, message: String = "") {
        name.text = NativeCallUiPolicy.clean(caller)
        status.text = state
        detail.text = NativeCallUiPolicy.clean(message, 240)
        detail.visibility = if (message.isBlank()) View.GONE else View.VISIBLE
    }

    fun incoming(onAnswer: () -> Unit, onDecline: () -> Unit) {
        if (!incoming || buttons.childCount == 0) {
            incoming = true; buttons.removeAllViews()
            buttons.addView(end.first, LinearLayout.LayoutParams(0, -2, 1f))
            (end.first.getChildAt(1) as TextView).text = "Decline"
            end.second.contentDescription = "Decline call"
            buttons.addView(answer.first, LinearLayout.LayoutParams(0, -2, 1f))
        }
        end.first.setOnClickListener { onDecline() }
        end.second.setOnClickListener { onDecline() }
        answer.first.setOnClickListener { if (answer.second.isEnabled) onAnswer() }
        answer.second.setOnClickListener { onAnswer() }
    }

    fun active(onMute: () -> Unit, onSpeaker: () -> Unit, onEnd: () -> Unit) {
        if (incoming || buttons.childCount == 0) {
            incoming = false; buttons.removeAllViews()
            for (control in listOf(speaker, mute, end)) buttons.addView(control.first, LinearLayout.LayoutParams(0, -2, 1f))
            (end.first.getChildAt(1) as TextView).text = "End"
            end.second.contentDescription = "End call"
        }
        mute.second.setOnClickListener { onMute() }
        speaker.second.setOnClickListener { onSpeaker() }
        end.second.setOnClickListener { onEnd() }
    }

    fun controls(enabled: Boolean, muted: Boolean = false, loud: Boolean = false) {
        for (button in listOf(mute.second, speaker.second)) { button.isEnabled = enabled; button.alpha = if (enabled) 1f else .35f }
        mute.second.setImageDrawable(CallControlIcon(if (muted) "muted" else "mute", Color.WHITE))
        mute.second.contentDescription = if (muted) "Unmute microphone" else "Mute microphone"
        mute.second.isSelected = muted
        speaker.second.isSelected = loud
        speaker.second.contentDescription = if (loud) "Turn speaker off" else "Turn speaker on"
        speaker.second.background = rounded(if (loud) Color.rgb(20, 109, 94) else Color.rgb(36, 50, 57), 32)
    }

    fun incomingEnabled(enabled: Boolean) { answer.second.isEnabled = enabled; answer.second.alpha = if (enabled) 1f else .4f }

    fun primary(title: String? = null, onClick: (() -> Unit)? = null) {
        action.visibility = if (title == null) View.GONE else View.VISIBLE
        action.text = title.orEmpty()
        action.isEnabled = onClick != null
        action.setOnClickListener { onClick?.invoke() }
    }
}

internal class CallControlIcon(private val kind: String, private val color: Int) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeWidth = 2f; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
    }
    override fun draw(canvas: Canvas) {
        canvas.save(); canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
        canvas.scale(bounds.width() / 24f, bounds.height() / 24f); paint.color = color
        when (kind) {
            "mute", "muted" -> {
                canvas.drawRoundRect(9f, 3f, 15f, 15f, 3f, 3f, paint)
                canvas.drawArc(6f, 8f, 18f, 19f, 0f, 180f, false, paint)
                canvas.drawLine(12f, 19f, 12f, 22f, paint); canvas.drawLine(9f, 22f, 15f, 22f, paint)
                if (kind == "muted") canvas.drawLine(3f, 3f, 21f, 21f, paint)
            }
            "speaker" -> {
                val path = Path().apply { moveTo(3f, 9f); lineTo(7f, 9f); lineTo(12f, 5f); lineTo(12f, 19f); lineTo(7f, 15f); lineTo(3f, 15f); close() }
                canvas.drawPath(path, paint)
                canvas.drawArc(11f, 6f, 20f, 18f, -60f, 120f, false, paint)
                canvas.drawArc(10f, 2f, 25f, 22f, -52f, 104f, false, paint)
            }
            "back" -> { canvas.drawLine(15f, 5f, 8f, 12f, paint); canvas.drawLine(8f, 12f, 15f, 19f, paint) }
            else -> {
                if (kind == "end") canvas.rotate(135f, 12f, 12f)
                val path = Path().apply {
                    moveTo(5f, 3f); lineTo(9f, 3f); lineTo(11f, 8f); lineTo(8f, 10f)
                    cubicTo(9f, 13f, 11f, 15f, 14f, 16f); lineTo(16f, 13f)
                    lineTo(21f, 15f); lineTo(21f, 19f); quadTo(20f, 22f, 16f, 20f)
                    cubicTo(9f, 18f, 4f, 13f, 3f, 7f); quadTo(2f, 4f, 5f, 3f); close()
                }
                canvas.drawPath(path, paint)
            }
        }
        canvas.restore()
    }
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(colorFilter: ColorFilter?) { paint.colorFilter = colorFilter }
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
