package com.propulse.businessos.hybrid

import org.json.JSONObject
import java.math.BigInteger

/**
 * Pure cursor state machine for GET /api/mobile/changes (lead, quotation, customer).
 * Validates owner scope, domain, monotonic commit revisions and generation changes.
 */
internal object DomainFeedCursor {
    val domains=setOf("lead","quotation","customer","project","invoice","payment")
    private val revision=Regex("0|[1-9][0-9]{0,18}")
    private val positive=Regex("[1-9][0-9]{0,18}")
    private val uuid=Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    private val responseKeys=setOf("mobileScope","complete","domain","generation","headRevision","floorRevision","hasMore","changes")
    private val deltaKeys=setOf("recordId","revision","action")

    data class Cursor(val domain:String,val afterRevision:String="0",val generation:String?=null)
    data class Step(val resync:Boolean,val cursor:Cursor,val upserts:List<String>,val deletes:List<String>,val hasMore:Boolean)

    fun query(cursor:Cursor,limit:Int=200):String {
        require(cursor.domain in domains) {"Unsupported feed domain"}
        require(revision.matches(cursor.afterRevision)) {"Invalid feed revision"}
        cursor.generation?.let {require(uuid.matches(it)) {"Invalid feed generation"}}
        val bounded=limit.coerceIn(1,500)
        val base="/api/mobile/changes?domain=${cursor.domain}&after=${cursor.afterRevision}&limit=$bounded"
        return if(cursor.generation!=null) "$base&generation=${cursor.generation}" else base
    }

    fun apply(cursor:Cursor,response:JSONObject,expectedScope:String):Step {
        require(cursor.domain in domains) {"Unsupported feed domain"}
        require(response.keys().asSequence().toSet()==responseKeys) {"Unexpected feed payload"}
        require(response.optString("mobileScope")==expectedScope) {"Mismatched feed scope"}
        require(response.optString("domain")==cursor.domain) {"Mismatched feed domain"}
        val complete=response.opt("complete")
        val hasMore=response.opt("hasMore")
        require(complete is Boolean && hasMore is Boolean) {"Invalid feed flags"}
        val headText=response.optString("headRevision")
        val floorText=response.optString("floorRevision")
        require(revision.matches(headText) && revision.matches(floorText)) {"Invalid feed bounds"}
        val head=BigInteger(headText)
        val generation=if(response.isNull("generation")) null else response.optString("generation").also {require(uuid.matches(it)) {"Invalid feed generation"}}
        val changes=response.optJSONArray("changes")?:throw IllegalArgumentException("Missing feed changes")
        if(!complete || generation==null || (cursor.generation!=null && cursor.generation!=generation)) {
            return Step(resync=true,cursor=Cursor(cursor.domain),upserts=emptyList(),deletes=emptyList(),hasMore=false)
        }
        var previous=BigInteger.valueOf(-1)
        val latest=linkedMapOf<String,String>()
        var lastRev="0"
        for(i in 0 until changes.length()) {
            val row=changes.optJSONObject(i)?:throw IllegalArgumentException("Invalid feed delta")
            require(row.keys().asSequence().toSet()==deltaKeys) {"Unexpected delta fields"}
            val recordId=row.optString("recordId")
            val revText=row.optString("revision")
            val action=row.optString("action")
            require(uuid.matches(recordId) && positive.matches(revText) && action in setOf("upsert","delete")) {"Invalid feed delta"}
            val rev=BigInteger(revText)
            require(rev>previous && rev<=head) {"Non-monotonic feed revision"}
            previous=rev
            lastRev=revText
            latest[recordId]=action
        }
        require(!hasMore || changes.length()>0) {"Empty paginated feed response"}
        val upserts=latest.filterValues {it=="upsert"}.keys.toList()
        val deletes=latest.filterValues {it=="delete"}.keys.toList()
        val nextText=if(hasMore) lastRev else headText
        val resolved=if(BigInteger(nextText)>=BigInteger(cursor.afterRevision)) nextText else cursor.afterRevision
        return Step(resync=false,cursor=Cursor(cursor.domain,resolved,generation),upserts=upserts,deletes=deletes,hasMore=hasMore)
    }
}
