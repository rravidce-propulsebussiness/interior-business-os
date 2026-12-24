package com.propulse.businessos.hybrid

/** Tickets are issued on the WebView UI thread. Workers can check whether
 * a queued read is still useful; delivery must also recheck on the UI thread.
 * A same-URL reload or intervening navigation invalidates older replies. */
internal class ModuleReplyGate {
    data class Ticket internal constructor(val document:Long,val generation:Long)
    @Volatile private var generation=0L

    fun begin(document:Long):Ticket = Ticket(document,++generation)
    fun snapshot(document:Long):Ticket = Ticket(document,generation)
    fun current(ticket:Ticket,document:Long):Boolean =
        ticket.document==document && ticket.generation==generation
}
