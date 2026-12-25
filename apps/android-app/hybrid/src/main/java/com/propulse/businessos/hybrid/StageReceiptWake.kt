package com.propulse.businessos.hybrid

/** Defer an explicit receipt read behind the current native network pass.
 * Repeated waiting requests share one task. A request arriving after a running
 * task's scan gets one later turn, so an active JobScheduler job cannot lose it. */
internal class StageReceiptWake(private val enqueue:(()->Unit)->Unit) {
    private class Entry(var next:(()->Unit)?)
    private val waiting=mutableMapOf<String,Entry>()
    fun request(key:String,current:()->Boolean,read:()->Unit) {
        val work={if(current())read()}
        val fresh=synchronized(this) {
            val prior=waiting[key]
            if(prior!=null) {prior.next=work;null}
            else Entry(work).also {waiting[key]=it}
        }?:return
        schedule(key,fresh)
    }
    private fun schedule(key:String,entry:Entry) {
        try {
            enqueue {
                val work=synchronized(this) {
                    check(waiting[key]===entry)
                    entry.next.also {entry.next=null}
                }
                try {work?.invoke()}
                finally {
                    val again=synchronized(this) {
                        if(entry.next==null) {waiting.remove(key);false} else true
                    }
                    if(again)schedule(key,entry)
                }
            }
        } catch(error:Throwable) {
            synchronized(this) {if(waiting[key]===entry)waiting.remove(key)}
            throw error
        }
    }
}
