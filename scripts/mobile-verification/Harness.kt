package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

// Device services are simulated. The production PhoneForms, Edits and HybridSync
// classes are compiled unchanged and use the actual web routes via the test driver.
object R { object string { const val business_os_origin = 1 } }
object ReplyPump { fun kick(c:Context){} }
object ChatFiles { fun scope(c:Context)=c.scope }
object LocalWork {
    val io=java.util.concurrent.Executor { it.run() }
    fun session(c:Context)=c.device
    fun read(c:Context,id:String)=JSONObject(c.data[id]?:"{}")
    fun save(c:Context,id:String,data:JSONObject){ c.data[id]=data.toString() }
}
class NativeCallApi(val c:Context, line:String){
    class Failure(val status:Int): Exception("HTTP $status")
    fun call(op:String, body:JSONObject?=null):JSONObject{
        println(JSONObject().put("op",op).put("device",c.device).put("body",body))
        val result=JSONObject(readln())
        if(result.getInt("status")!=200)throw Failure(result.getInt("status"))
        return result.getJSONObject("data")
    }
    fun editScope()=call("scope").getString("scope")
    fun workspace()=call("workspace")
    fun uploadEdit(body:JSONObject):Boolean{
        c.attempts++
        val ok=call("save",body).getBoolean("saved")
        if(c.loseReply){ c.loseReply=false;throw java.io.IOException("Test connection loss") }
        return ok
    }
}
object SavedWebsite {
    fun connected(c:Context)=c.online
    fun update(c:Context,page:Uri,agent:String,active:()->Boolean,done:(Boolean)->Unit){
        check(active())
        val snapshot=NativeCallApi(c,"").workspace()
        c.scope=snapshot.getString("scope")
        LocalWork.save(c,"snapshot",snapshot)
        done(true)
    }
}
fun refresh(c:Context) {
    val latch=CountDownLatch(1)
    HybridSync.refresh(c,Uri.parse("/dashboard"),"test",true,done={ latch.countDown() })
    check(latch.await(15,TimeUnit.SECONDS)) {"Refresh timeout"}
}
fun lead(c:Context):JSONObject {
    val rows=LocalWork.read(c,"snapshot").getJSONObject("records").getJSONArray("Leads")
    for(i in 0 until rows.length()){
        val row=rows.getJSONObject(i)
        if(row.getString("title").contains("DEMO-L-RAHUL"))return row.getJSONObject("edit")
    }
    error("Missing demo lead for "+c.device)
}
fun save(c:Context, notes:String){
    c.online=false
    val base=lead(c)
    val id=base.getString("id")
    val req=JSONObject().put("id","test-request").put("kind","leads").put("record",id)
        .put("version",base.getInt("version")).put("patch",JSONObject().put("notes",notes))
    val reply=PhoneForms.enqueue(c,c.scope,Uri.parse("/dashboard/crm/leads/"+id),req.toString())
    check(reply.optBoolean("queued")) { "Queue rejected "+reply }
    check(!PhoneForms.enqueue(c,c.scope,Uri.parse("/dashboard/crm/leads/"+id),req.toString()).getBoolean("queued"))
    val before=c.attempts
    refresh(c)
    check(c.attempts==before && Edits.read(c).length()==1)
}
fun notes(c:Context)=lead(c).getJSONObject("fields").getString("notes")
fun verify(){
    val a=Context("owner")
    val b=Context("sales")
    refresh(a);refresh(b)
    check(a.scope!=b.scope&&a.scope.substringAfter(':')==b.scope.substringAfter(':'))
    check(lead(a).getString("id")==lead(b).getString("id"))
    save(a,"First offline edit")
    check(notes(b)!="First offline edit")
    a.online=true
    refresh(a);refresh(b)
    check(Edits.read(a).length()==0&&notes(b)=="First offline edit") { "Owner upload or sales pull failed: "+Edits.read(a) }
    System.err.println("PASS owner offline save, duplicate suppression, reconnect, sales refresh")
    save(a,"Older offline edit");save(b,"New sales update")
    b.online=true;refresh(b)
    check(Edits.read(b).length()==0) { "Sales upload failed: "+Edits.read(b) }
    a.online=true;refresh(a)
    val queue=Edits.read(a)
    check(queue.length()==1&&queue.getJSONObject(queue.keys().next()).getString("error").contains("changed"))
    check(notes(a)=="New sales update")
    System.err.println("PASS sales upload, owner sees newer version and stale offline save remains for review")
    val before=lead(b).getInt("version")
    save(b,"Lost response")
    b.loseReply=true;b.online=true
    refresh(b)
    check(Edits.read(b).length()==1)
    refresh(b);refresh(a)
    check(Edits.read(b).length()==0&&notes(a)=="Lost response"&&lead(a).getInt("version")==before+1)
    System.err.println("PASS lost response followed by retry committed the change exactly once")
    val other=Context("owner");refresh(other);save(other,"Must stay local")
    other.device="sales"
    other.online=true;refresh(other)
    check(other.attempts==0&&Edits.read(other).length()==1&&notes(other)=="Lost response")
    System.err.println("PASS changing the signed-in user did not deliver another user's queue")
}
fun main(){
    try { verify();exitProcess(0) } catch(e:Throwable) { e.printStackTrace();exitProcess(1) }
}
