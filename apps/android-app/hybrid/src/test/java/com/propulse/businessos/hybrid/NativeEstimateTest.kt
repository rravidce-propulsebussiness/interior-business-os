package com.propulse.businessos.hybrid

import org.junit.Test
import org.junit.Assert.*

class NativeEstimateTest {
    @Test fun decimalEstimate() {
        assertEquals("128.125",NativeEstimate.value("1.25","102.50"))
        assertEquals("0",NativeEstimate.value(" 2 ","0"))
        assertEquals("0.02",NativeEstimate.value("0.1","0.2"))
    }
    @Test fun invalidEntry() {
        listOf("", "0", "-1", "1e4", "1.1234567", "NaN").forEach { assertNull(NativeEstimate.value(it,"4")) }
        assertNull(NativeEstimate.value("3","-5"))
    }
}
