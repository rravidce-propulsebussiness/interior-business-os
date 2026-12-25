package com.propulse.businessos.hybrid

internal object NativeEstimate {
    private val valid = Regex("[0-9]{1,15}([.][0-9]{1,6})?")
    fun value(quantity:String,rate:String):String? {
        if(!valid.matches(quantity.trim()) || !valid.matches(rate.trim()))return null
        val count=quantity.trim().toBigDecimal()
        if(count.signum()<=0)return null
        return (count*rate.trim().toBigDecimal()).stripTrailingZeros().toPlainString()
    }
}
