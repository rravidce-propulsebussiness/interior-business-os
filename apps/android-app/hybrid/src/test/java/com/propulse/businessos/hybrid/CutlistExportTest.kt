package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class CutlistExportTest {
    @Test fun reportCsvNeedsBoundedQuotedRowsAndVersion() {
        val version="a".repeat(64)
        val csv="\uFEFF\"Amount\"\r\n\"510\""
        assertTrue(CutlistExport.validReport(csv,version))
        assertTrue(CutlistExport.validReport("\uFEFF",version))
        assertFalse(CutlistExport.validReport(csv,"invalid"))
        assertFalse(CutlistExport.validReport("Amount,510",version))
        assertFalse(CutlistExport.validReport(csv+"\u0000",version))
        assertFalse(CutlistExport.validReport(csv.repeat(150000),version))
    }
    @Test fun acceptsQuotedFactoryDataAndRejectsUnrelatedOrOversizedBridgeMessages(){
        val csv="\"Code\",\"Item\",\"Panel\",\"Rotated\"\r\n\"A\",\"Cabinet\",\"డోర్\",\"No\""
        assertTrue(CutlistExport.valid(csv))
        assertFalse(CutlistExport.valid(csv.substringBefore("\r\n")))
        assertFalse(CutlistExport.valid(csv.replace("Cabinet","\u0000")))
        assertFalse(CutlistExport.valid(csv.replace("Cabinet","a".repeat(2_000_000))))
        assertFalse(CutlistExport.valid("content://documents/private"))
    }

    @Test fun distinguishesDraftRegistersAndChecksVersionAndSize(){
        val version="a".repeat(64)
        val summary="\uFEFF\"Document No.\",\"Date\",\"Document Type\",\"Our Business\",\"Our GSTIN\"\r\n"
        val items=summary.replace("Our Business","Counterparty")
        assertTrue(CutlistExport.validGst(summary,"summary",version))
        assertTrue(CutlistExport.validGst(items,"items",version))
        assertFalse(CutlistExport.validGst(items,"summary",version))
        assertFalse(CutlistExport.validGst(summary,"json",version))
        assertFalse(CutlistExport.validGst(summary,"summary","unknown"))
        assertFalse(CutlistExport.validGst(summary+"a".repeat(2_000_000)+"\r\n","summary",version))
        assertFalse(CutlistExport.valid(summary))
    }
}
