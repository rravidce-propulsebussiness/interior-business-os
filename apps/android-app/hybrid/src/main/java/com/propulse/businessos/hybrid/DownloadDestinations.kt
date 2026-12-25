package com.propulse.businessos.hybrid

import java.io.OutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/** One active writer owns a destination across Activities and login changes.
 * Provider open/write/close/delete calls share the same lock, including a late
 * close that could otherwise publish an older buffered document. */
internal class DownloadDestinations {
    internal class Slot {
        val lock=Any()
        val latest=AtomicLong()
        var output:OutputStream?=null
    }
    private val slots=ConcurrentHashMap<String,Slot>()
    private val sequence=AtomicLong()

    fun claim(destination:String,current:()->Boolean):Ticket {
        check(destination.isNotEmpty() && current())
        val id=sequence.incrementAndGet()
        val slot=slots.computeIfAbsent(destination){Slot()}
        check(current())
        // Claiming never waits for a provider on the UI thread. An older claim
        // that was suspended here cannot supersede a newer request.
        slot.latest.accumulateAndGet(id){previous,next->maxOf(previous,next)}
        return Ticket(slot,id,current)
    }

    inner class Ticket internal constructor(private val slot:Slot,private val id:Long,
                                            private val permitted:()->Boolean) {
        @Volatile private var released=false
        private var opened:OwnedOutput?=null
        fun latest()=slot.latest.get()==id
        fun current()=!released && latest() && permitted()

        fun <T> perform(allowed:()->Boolean={true},effect:()->T):T=synchronized(slot.lock) {
            check(current() && allowed()) { "Download changed" }
            val result=effect()
            check(current() && allowed()) { "Download changed" }
            result
        }

        fun install(allowed:()->Boolean={true},write:()->Unit,retire:()->Unit) {
            perform(allowed,write)
            // A completed write is not authority to retire another checkpoint
            // after a new request, session or Sync choice replaced this one.
            perform(allowed,retire)
        }

        fun open(allowed:()->Boolean={true},create:()->OutputStream):OutputStream=synchronized(slot.lock) {
            check(current() && allowed() && opened==null) { "Download changed" }
            // Close an old provider handle before the new one can truncate or
            // replace the file. The old caller's later close becomes a no-op.
            slot.output?.close()
            check(current() && allowed()) { "Download changed" }
            val output=OwnedOutput(create(),allowed)
            opened=output
            slot.output=output
            try {
                check(current() && allowed()) { "Download changed" }
                output
            } catch(error:Exception) {
                runCatching { output.close() }
                throw error
            }
        }

        fun discard(remove:()->Unit):Boolean=synchronized(slot.lock) {
            val output=opened?:return@synchronized false
            if(!current() || !output.allowed())return@synchronized false
            output.close()
            if(!current() || !output.allowed())return@synchronized false
            remove()
            true
        }

        fun release() {
            released=true
            opened?.close()
            // Keep only the slot's numeric tombstone. Removing its lock would
            // let a late callback race a new writer using a recreated slot.
        }

        private inner class OwnedOutput(private val delegate:OutputStream,val allowed:()->Boolean):OutputStream() {
            @Volatile private var closed=false
            private fun writeCurrent(effect:()->Unit)=synchronized(slot.lock) {
                check(!closed && current() && allowed()) { "Download changed" }
                effect()
                check(current() && allowed()) { "Download changed" }
            }
            override fun write(value:Int)=writeCurrent {delegate.write(value)}
            override fun write(bytes:ByteArray,offset:Int,length:Int)=writeCurrent {delegate.write(bytes,offset,length)}
            override fun flush()=writeCurrent {delegate.flush()}
            override fun close() {
                if(closed)return
                synchronized(slot.lock) {
                    if(!closed) {
                        closed=true
                        try {delegate.close()} finally {if(slot.output===this)slot.output=null}
                    }
                }
            }
        }
    }

    companion object { val shared=DownloadDestinations() }
}
