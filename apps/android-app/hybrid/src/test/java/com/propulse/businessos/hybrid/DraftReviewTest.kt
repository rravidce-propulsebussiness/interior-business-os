package com.propulse.businessos.hybrid

import org.junit.Test
import org.junit.Assert.*

class DraftReviewTest {
    private fun line(id:String,project:String,q:String,pending:Boolean=false)=DraftReview.Entry(
        id,mapOf("Project" to project,"Quantity" to q,"Rate" to "10.25","Item" to "Board"),pending)
    @Test fun separateProjectsAndPreferQueuedChanges() {
        val rows=listOf(line("1","A","2",true),line("1","A","8"),line("2","A","0.5"),line("3","B","4"))
        val result=DraftReview.sheets("Construction BOQ",rows)
        assertEquals(2,result.size)
        assertEquals(2,result.first().rows.size)
        assertTrue(result.first().footer.endsWith("25.625"))
        assertTrue(result.last().footer.endsWith("41"))
    }
    @Test fun noPartialTotals(){
        assertTrue(DraftReview.sheets("Interior BOQ",listOf(line("1","A","1.2"))).single().footer.contains("unavailable"))
        assertTrue(DraftReview.sheets("BOQ & Estimating",listOf(line("1","A","3"),line("2","A",""))).single().footer.contains("unavailable"))
        assertTrue(DraftReview.sheets("Customers",listOf(line("1","A","2"))).isEmpty())
    }
    @Test fun draftAmounts(){
        val entries=listOf("2.30","4.75").map { DraftReview.Entry(it,mapOf("Amount" to it),false) }
        assertTrue(DraftReview.sheets("Finance",entries).single().footer.contains("7.05"))
    }
}
