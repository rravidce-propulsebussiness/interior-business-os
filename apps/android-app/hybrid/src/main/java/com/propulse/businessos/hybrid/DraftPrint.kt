package com.propulse.businessos.hybrid

import android.app.Activity
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.*
import android.print.pdf.PrintedPdfDocument
import android.text.*
import java.io.FileOutputStream

/** Generate a text-only review copy directly through Android's PDF print adapter. */
internal class DraftPrint(private val activity: Activity) {
    fun show(title: String, rows: List<Pair<String,String>>, owner: String) {
        val session = LocalWork.session(activity)
        fun allowed() = owner.isNotEmpty() && !activity.isDestroyed && session == LocalWork.session(activity) &&
            owner == ChatFiles.scope(activity) && PhoneSync.enabled(activity, owner)
        if (!allowed() || rows.isEmpty()) return
        val text = rows.joinToString("\n\n") { it.first + "\n" + it.second }
        val adapter = object : PrintDocumentAdapter() {
            var attributes: PrintAttributes? = null
            var layout: StaticLayout? = null
            var breaks = listOf<Int>()
            override fun onLayout(old: PrintAttributes?, new: PrintAttributes, cancel: CancellationSignal,
                                  callback: LayoutResultCallback, extras: Bundle?) {
                if (cancel.isCanceled || !allowed()) return callback.onLayoutCancelled()
                runCatching {
                    val doc = PrintedPdfDocument(activity,new)
                    try {
                        val rect = doc.pageContentRect
                        require(rect.width()>80 && rect.height()>100)
                        val lines = StaticLayout.Builder.obtain(text,0,text.length,
                            TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize=11f },rect.width())
                            .setIncludePad(false).build()
                        val offsets = mutableListOf(0)
                        for (line in 0 until lines.lineCount) {
                            if(lines.getLineBottom(line)-offsets.last()>rect.height()-44)
                                offsets.add(lines.getLineTop(line))
                        }
                        attributes=new
                        layout=lines
                        breaks=offsets
                    } finally { doc.close() }
                }.onFailure { return callback.onLayoutFailed("Select a larger page size.") }
                callback.onLayoutFinished(PrintDocumentInfo.Builder("Business-OS-Draft.pdf")
                    .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(breaks.size).build(),old!=new)
            }
            override fun onWrite(pages: Array<out PageRange>, destination: ParcelFileDescriptor,
                                 cancel: CancellationSignal, callback: WriteResultCallback) {
                val lines = layout ?: return callback.onWriteFailed("Layout unavailable")
                val written = mutableListOf<PageRange>()
                runCatching {
                    val doc = PrintedPdfDocument(activity,requireNotNull(attributes))
                    try {
                        for (index in breaks.indices) {
                            if (pages.none { index in it.start..it.end }) continue
                            if (cancel.isCanceled || !allowed()) return callback.onWriteCancelled()
                            val page = doc.startPage(index)
                            val c = page.canvas
                            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize=12f;typeface=Typeface.DEFAULT_BOLD }
                            c.drawText("Business OS · Draft for review · "+(index+1),0f,13f,paint)
                            c.drawText(title.take(50),0f,30f,paint)
                            val start=breaks[index]
                            val end=breaks.getOrNull(index+1) ?: lines.height
                            c.translate(0f,42f)
                            c.clipRect(0,0,lines.width,end-start)
                            c.translate(0f,-start.toFloat())
                            lines.draw(c)
                            doc.finishPage(page)
                            written.add(PageRange(index,index))
                        }
                        if (cancel.isCanceled || !allowed()) return callback.onWriteCancelled()
                        FileOutputStream(destination.fileDescriptor).use { doc.writeTo(it) }
                    } finally { doc.close() }
                }.onFailure { return callback.onWriteFailed("Unable to print draft") }
                callback.onWriteFinished(written.toTypedArray())
            }
        }
        activity.getSystemService(PrintManager::class.java).print("Business OS draft",adapter,null)
    }
}
