package android.content
class ComponentName(c:Context,job:Class<*>)
open class Context(var device:String="") {
    val data=mutableMapOf<String,String>()
    var online=true
    var scope=""
    var attempts=0
    var loseReply=false
    val applicationContext get()=this
    val mainLooper=android.os.Looper()
    fun getString(id:Int)="https://test.invalid"
    fun getSystemService(type:Class<android.app.job.JobScheduler>)=android.app.job.JobScheduler()
}
