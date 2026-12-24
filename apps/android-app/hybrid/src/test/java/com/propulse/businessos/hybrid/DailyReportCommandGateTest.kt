package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class DailyReportCommandGateTest {
    @Test fun bundledDailyReportCannotBypassItsOriginalSubmissionReceipt() {
        assertFalse(PhoneForms.legacyCommandAllowed("cmd_report_add",true))
        assertTrue(PhoneForms.legacyCommandAllowed("cmd_report_add",false))
        for(kind in listOf("cmd_check_add","cmd_request_materials","cmd_snag"))
            assertTrue(PhoneForms.legacyCommandAllowed(kind,true))
        assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",true));assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",false))
    }
}
