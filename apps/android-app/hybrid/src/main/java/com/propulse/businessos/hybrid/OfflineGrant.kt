package com.propulse.businessos.hybrid

/** Only an authorized module response can renew a lease. Cached reads never do. */
internal object OfflineGrant {
    // Notify the active WebView after an authenticated denial. Background
    // changes are checked again from storage when the activity resumes.
    @Volatile var invalidated:((String?)->Unit)?=null
    const val DAY=86_400_000L
    private val extended=setOf("dashboard","projects","boq","cutlist","quotations","leads",
        "packages","rates","ratecard","marketplace")
    fun duration(module:String, serverSeconds:Long):Long {
        val max=if(module in extended) 7*DAY else DAY
        return if(serverSeconds < 0) DAY else serverSeconds.coerceAtMost(max/1000)*1000
    }
    // Reconcile an already mounted view when an authorized response shortens
    // its deadline, even when the content version has not changed.
    fun shortened(previous:Long,previousDuration:Long,issued:Long,duration:Long):Boolean =
        valid(previous,previousDuration,issued) && duration < previousDuration - (issued-previous)

    fun valid(issued:Long,duration:Long,now:Long):Boolean =
        issued>0 && now>=issued && duration in 1L..7*DAY && now-issued<duration
}
