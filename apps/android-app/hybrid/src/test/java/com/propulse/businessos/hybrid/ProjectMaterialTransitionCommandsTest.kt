package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectMaterialTransitionCommandsTest {
    private val f=MaterialFixture
    @Test fun allSixActionsRetainOriginalRawSpellingAndMatchOnlyTheirCanonicalResult() {
        for(action in ProjectMaterialTransitionSources.actions) {
            val target=f.target(status=when(action){"approve","reject"->"requested";"place_outside_order"->"approved";else->"ordered"})
            val values=f.values(action).put("reference","  Original supplier 😀  ").put("delivery_date","2026-12-24").put("delivery_window","evening").put("order_amount"," 0001.20 ").put("received_quantity","0002.500")
            val raw=f.raw(values,target);val input=ProjectMaterialTransitionCommands.derive(target,values);val receipt=f.receipt(raw)
            f.same(values,input.getJSONObject("values"));assertTrue(ProjectMaterialTransitionCommands.receipt(input,f.operation,receipt))
            for(name in listOf("projectId","materialId","submissionId"))assertFalse(ProjectMaterialTransitionCommands.receipt(input,f.operation,f.copy(receipt).put(name,f.request)))
            assertFalse(ProjectMaterialTransitionCommands.receipt(input,f.operation,f.copy(receipt).apply {getJSONObject("target").put("version",target.version+1)}))
            assertFalse(ProjectMaterialTransitionCommands.receipt(input,f.operation,f.copy(receipt).apply {getJSONObject("values").put("order_amount","1.20")}))
            assertFalse(ProjectMaterialTransitionCommands.receipt(input,f.operation,f.copy(receipt).apply {getJSONObject("result").put("reference","Different result")}))
            assertFalse(ProjectMaterialTransitionCommands.receipt(input,f.operation,f.copy(receipt).put("extra",true)))
        }
    }
    @Test fun decimalNormalizationNeverUsesFloatingPointOrDropsRawLeadingZeros() {
        for((raw,expected) in listOf("0" to "0.00","000001.2" to "1.20","\u00a000000001.20\ufeff" to "1.20","100000000.00" to "100000000.00"))assertEquals(expected,ProjectMaterialTransitionCommands.decimal(raw,2,true))
        assertEquals("100000000.000",ProjectMaterialTransitionCommands.decimal("000100000000.000",3,false))
        for(raw in listOf("-0","+1","1e2",".5","1.","1.234","100000000.01","NaN","\u00851"))assertNull(ProjectMaterialTransitionCommands.decimal(raw,2,true))
        for(raw in listOf("0","0.000","1.0000","100000000.001"))assertNull(ProjectMaterialTransitionCommands.decimal(raw,3,false))
    }
    @Test fun onlyActionRelevantBusinessFieldsAreValidatedButAllRawJsonTextStaysBound() {
        val values=f.values().put("reference","unfinished supplier").put("delivery_date","2026-").put("delivery_window","invalid").put("order_amount","-").put("received_quantity","not yet")
        val input=ProjectMaterialTransitionCommands.derive(f.target(),values);f.same(values,input.getJSONObject("values"))
        val invalid=f.copy(values).put("reference","raw\u0000retained");ProjectMaterialTransitionCommands.validateValues(invalid)
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(f.target(),invalid)}
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.validateValues(f.copy(values).put("reference","partial\uD800"))}
        val oversized=f.values().put("reference","\u0001".repeat(16000)).put("decision_note","\u0002".repeat(16000))
        ProjectMaterialTransitionCommands.validateValues(oversized);assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(f.target(),oversized)}
        for(field in listOf("reference","decision_note"))assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.validateValues(f.values().put(field,"x".repeat(16001)))}
    }
    @Test fun blankOptionalValuesPreservePriorFactsInsteadOfInventingQuantityOrZeroAmount() {
        val target=f.target(status="ordered").copy(state=f.state("ordered").copy(orderAmount="25.50",receivedQuantity=null,reference="Original PO"))
        val values=f.values("confirm_received").put("received_quantity","  ")
        val result=ProjectMaterialTransitionCommands.expected(target,values);assertEquals("received",result.status);assertNull(result.receivedQuantity);assertEquals("25.50",result.orderAmount)
        val approved=target.copy(state=target.state.copy(status="approved"));val placed=f.values("place_outside_order").put("reference","  New supplier  ").put("delivery_date","2026-12-24").put("delivery_window","anytime").put("order_amount","  ")
        assertEquals("25.50",ProjectMaterialTransitionCommands.expected(approved,placed).orderAmount)
        val decided=f.target().copy(state=f.state().copy(decisionNote="Earlier reason"))
        assertEquals("Earlier reason",ProjectMaterialTransitionCommands.expected(decided,f.values("reject").put("decision_note","  ")).decisionNote)
    }
    @Test fun canonicalStatusMarketplaceAndDateGuardsNeverBecomeAnAlternateWriter() {
        for(status in listOf("approved","ordered","received","rejected"))assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(f.target(status=status),f.values("approve"))}
        val live=f.target(status="approved").copy(state=f.state("approved").copy(marketplaceOrderId=f.request,marketplaceStatus="requested"))
        val place=f.values("place_outside_order").put("reference","Vendor PO").put("delivery_date","2026-12-24").put("delivery_window","evening")
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(live,place)}
        assertTrue(ProjectMaterialTransitionCommands.valid(ProjectMaterialTransitionCommands.derive(live.copy(state=live.state.copy(marketplaceStatus="rejected")),place)))
        val amount=f.values("order_amount").put("order_amount","0")
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(live.copy(state=live.state.copy(status="ordered")),amount)}
        for(date in listOf("2026-02-29","0000-01-01","2026-2-01","2026-12-24 "))assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(f.target(status="approved"),f.copy(place).put("delivery_date",date))}
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(f.target(ProjectMaterialTransitionSources.MAX_WRITE_VERSION+1),f.values())}
    }
    @Test fun receiptEnvelopeIsReadOnlyAndNeverReusesTheLegacyGenericKind() {
        val input=ProjectMaterialTransitionCommands.derive(f.target(),f.values())
        assertEquals("project-material-transition",ProjectMaterialTransitionCommands.envelope(f.owner,input,f.operation,false).getString("kind"))
        assertEquals("project-material-transition-receipt",ProjectMaterialTransitionCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.envelope(f.owner,input,"changed",true)}
        assertFalse(ProjectMaterialTransitionCommands.valid(f.copy(input).put("operation","delivery")))
    }
}
