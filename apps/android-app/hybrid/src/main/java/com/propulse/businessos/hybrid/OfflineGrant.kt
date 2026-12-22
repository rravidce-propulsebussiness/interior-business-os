package com.propulse.businessos.hybrid

/** Only an authorized module response can renew a lease. Cached reads never do. */
internal object OfflineGrant {
    // Notify the active WebView after an authenticated denial. Background
    // changes are checked again from storage when the activity resumes.
    @Volatile var invalidated:((String?)->Unit)?=null
    const val DAY=86_400_000L
    private val extended=setOf("dashboard","projects","boq","cutlist","quotations","leads")
    fun duration(module:String, serverSeconds:Long):Long {
        val max=if(module in extended) 7*DAY else DAY
        return if(serverSeconds < 0) DAY else serverSeconds.coerceAtMost(max/1000)*1000
    }
    fun valid(issued:Long,duration:Long,now:Long):Boolean =
        issued>0 && now>=issued && duration in 1L..7*DAY && now-issued<duration
}
