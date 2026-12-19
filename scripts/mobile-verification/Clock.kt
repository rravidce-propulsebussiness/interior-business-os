package android.os
object SystemClock { fun elapsedRealtime()=System.nanoTime()/1000000 }
class Looper { companion object { fun getMainLooper()=Looper() } }
class Handler(looper:Looper){ fun post(f:()->Unit){f()} }
