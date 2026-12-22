package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class CutlistExportTest {
    @Test fun acceptsQuotedFactoryDataAndRejectsUnrelatedOrOversizedBridgeMessages(){
        val csv="\"Code\",\"Item\",\"Panel\",\"Rotated\"\r\n\"A\",\"Cabinet\",\"డోర్\",\"No\""
        assertTrue(CutlistExport.valid(csv))
        assertFalse(CutlistExport.valid(csv.substringBefore("\r\n")))
        assertFalse(CutlistExport.valid(csv.replace("Cabinet","\u0000")))
        assertFalse(CutlistExport.valid(csv.replace("Cabinet","a".repeat(2_000_000))))
        assertFalse(CutlistExport.valid("content://documents/private"))
    }
}
