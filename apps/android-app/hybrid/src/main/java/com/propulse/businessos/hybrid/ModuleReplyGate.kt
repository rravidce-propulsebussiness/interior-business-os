package com.propulse.businessos.hybrid

/** Used only on the WebView UI thread. A same-URL reload or an intervening
 * navigation must not allow an earlier asynchronous module reply through. */
internal class ModuleReplyGate {
    data class Ticket internal constructor(val document:Long,val generation:Long)
    private var generation=0L

    fun begin(document:Long):Ticket = Ticket(document,++generation)
    fun snapshot(document:Long):Ticket = Ticket(document,generation)
    fun current(ticket:Ticket,document:Long):Boolean =
        ticket.document==document && ticket.generation==generation
}
