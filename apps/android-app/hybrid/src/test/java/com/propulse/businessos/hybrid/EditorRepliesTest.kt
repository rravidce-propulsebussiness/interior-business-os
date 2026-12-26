package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class EditorRepliesTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val menu="a".repeat(64)
    private val base="editor:$owner:$menu:quotation-options"
    private val source="https://example.org/dashboard/operations/command/milestone_progress?id=33333333-3333-4333-8333-333333333333"
    private val destination="https://example.org/dashboard/operations/project_milestones"
    private fun frame()=EditorReplies.Document(7,owner,menu,base,null)
    @Test fun pendingGenerationAndSaveRepliesSurviveSameDocumentBundledNavigation() {
        val original=frame()
        assertTrue(EditorReplies.allowed(original,original,source,destination,base,true))
        assertTrue(EditorReplies.allowed(original,original,source,"https://example.org/dashboard",base,true))
        val studio=original.copy(moduleLease=null,studioLease=base)
        assertTrue(EditorReplies.allowed(studio,studio,source,destination,base,true))
    }
    @Test fun realReloadAccountMenuOrLeaseChangesRejectEvenAnIdenticalUrl() {
        val original=frame()
        for(current in listOf(original.copy(epoch=8),original.copy(owner="other-owner"),original.copy(menu="b".repeat(64)),
            original.copy(moduleLease=null),original.copy(moduleLease=null,studioLease=base),original.copy(moduleLease=base+":other")))
            assertFalse(EditorReplies.allowed(original,current,source,source,base,true))
        assertFalse(EditorReplies.allowed(original,original,source,destination,null,true))
        assertFalse(EditorReplies.allowed(original,original,source,destination,base,false))
        assertFalse(EditorReplies.allowed(original,original,source,destination,base+":other",true))
        val generation=EditorRecovery.generation(EditorRecovery.store(owner,menu))
        assertTrue(EditorReplies.allowed(original,original,source,destination,base,true,generation))
        assertFalse(EditorReplies.allowed(original,original,source,destination,base,true,
            EditorRecovery.generation(EditorRecovery.store(owner,"b".repeat(64)))))
    }
    @Test fun hostedRepliesKeepTheirSameAddressRuleAndCannotCrossARealDocumentBoundary() {
        val original=frame().copy(moduleLease=null)
        assertTrue(EditorReplies.allowed(original,original,source,source,base,true))
        assertFalse(EditorReplies.allowed(original,original,source,destination,base,true))
        assertFalse(EditorReplies.allowed(original,original.copy(epoch=8),source,source,base,true))
        assertFalse(EditorReplies.allowed(original,original.copy(menu=null),source,source,base,true))
    }
}
