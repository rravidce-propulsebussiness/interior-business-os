package com.propulse.businessos.hybrid

/** Reply delivery is bound to a real WebView document, not a mutable SPA URL.
 * Request authorization still uses its captured route and the native store. */
internal object EditorReplies {
    data class Document(val epoch:Long,val owner:String,val menu:String?,val moduleLease:String?,val studioLease:String?)
    fun allowed(before:Document,after:Document,address:String,currentAddress:String,currentBase:String?,trustedDashboard:Boolean,replyGeneration:String?=null):Boolean {
        if(!trustedDashboard || before.epoch!=after.epoch || before.owner!=after.owner || before.menu!=after.menu ||
            before.moduleLease!=after.moduleLease || before.studioLease!=after.studioLease)return false
        // A response produced during an intervening menu change must not be
        // delivered merely because preferences later returned to the old menu.
        if(replyGeneration!=null && (before.menu==null || replyGeneration!=EditorRecovery.generation(EditorRecovery.store(before.owner,before.menu))))return false
        val lease=before.moduleLease?:before.studioLease
        // Hosted pages retain the earlier conservative same-address rule.
        if(lease==null)return address==currentAddress
        val menu=before.menu?:return false
        return before.owner.length==73 && menu.matches(Regex("[a-f0-9]{64}")) && lease==currentBase &&
            lease=="editor:${before.owner}:$menu:quotation-options"
    }
}
