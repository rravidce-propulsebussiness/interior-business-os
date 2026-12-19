package android.app.job
class JobParameters
open class JobService:android.content.Context(){
    open fun onStopJob(p:JobParameters)=false
    open fun onStartJob(p:JobParameters)=false
    fun jobFinished(p:JobParameters,retry:Boolean){}
}
class JobScheduler {
    fun getPendingJob(id:Int):JobInfo?=null
    fun schedule(info:JobInfo)=1
}
class JobInfo {
    companion object { const val NETWORK_TYPE_ANY=1;const val BACKOFF_POLICY_EXPONENTIAL=2 }
    class Builder(id:Int,cn:android.content.ComponentName) {
        fun setRequiredNetworkType(i:Int)=this
        fun setPersisted(b:Boolean)=this
        fun setBackoffCriteria(i:Long,j:Int)=this
        fun setPeriodic(ms:Long)=this
        fun build()=JobInfo()
    }
}
