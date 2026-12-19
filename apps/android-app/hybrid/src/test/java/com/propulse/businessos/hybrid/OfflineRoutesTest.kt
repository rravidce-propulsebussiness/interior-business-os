package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class OfflineRoutesTest {
    private val id="214dda3f-28d3-4330-beb8-286276012067"
    @Test fun privateMediaUsesOnlyCanonicalUrls(){
        assertTrue(OfflineRoutes.cacheMedia("/dashboard/quotations/$id/pdf","view=1"))
        assertTrue(OfflineRoutes.cacheMedia("/dashboard/projects/$id/site/media/$id",null))
        assertFalse(OfflineRoutes.cacheMedia("/dashboard/quotations/$id/pdf","access_token=test"))
        assertFalse(OfflineRoutes.cacheMedia("/dashboard/settings/company/export",null))
    }
    @Test fun formUrlsAcceptRecordIdsAndPositiveVersions(){
        val path="/dashboard/operations/command/inspection_save?id=$id"
        assertEquals(listOf(path),OfflineRoutes.related("/dashboard/operations/project_inspections/$id","""<a href="$path">Edit</a>"""))
        assertTrue(OfflineRoutes.filter("id",listOf(id)))
        assertTrue(OfflineRoutes.filter("version",listOf("7")))
        assertFalse(OfflineRoutes.filter("id",listOf("other")))
        assertFalse(OfflineRoutes.filter("version",listOf("-1")))
        assertTrue(OfflineRoutes.cacheMedia("/dashboard/operations/documents/inspection/$id/pdf",null))
    }
    @Test fun activePageComparisonIgnoresNextScriptsAndAttributes(){
        val old="<body><style>body{}</style><b>Report</b> 40<script nonce='abc'>first()</script></body>"
        val same="<body><b id='x'>Report</b> 40<script>second()</script></body>"
        assertEquals(OfflineRoutes.displayText(old),OfflineRoutes.displayText(same))
        assertNotEquals(OfflineRoutes.displayText(old),OfflineRoutes.displayText(same.replace("40","41")))
    }
    @Test fun redirectsAndModuleSelection(){
        assertEquals("/dashboard/execution/cutlist", OfflineRoutes.resolve("/dashboard/execution/interior"))
        assertEquals("/dashboard/projects",OfflineRoutes.resolve("/dashboard/site-projects"))
        assertEquals("/dashboard/projects?customer=$id",OfflineRoutes.resolve("/dashboard/customers/$id"))
        assertEquals("Finance",OfflineRoutes.sectionFor("/dashboard/billing/$id",listOf("Finance" to "/dashboard/finance")))
        assertNull(OfflineRoutes.sectionFor("/dashboard/billing/$id",emptyList()))
    }
    @Test fun relatedOnlyCollectsBoundedAuthorizedPageLinks(){
        val html=listOf("/dashboard/quotations/$id/studio?step=quote",
            "/dashboard/quotations/$id/preview","/dashboard/quotations/$id/pdf",
            "/dashboard/quotations/$id/delete","/dashboard/projects/$id",
            "https://other.test/dashboard/quotations/$id/studio").joinToString { """<a href="$it">Go</a>""" }
        assertEquals(listOf("/dashboard/quotations/$id/studio?step=quote","/dashboard/quotations/$id/preview"),
            OfflineRoutes.related("/dashboard/quotations",html))
        val tabs=(1..50).joinToString { """<a href="/dashboard/projects?page=$it">More</a>""" }
        assertEquals(10,OfflineRoutes.related("/dashboard/projects",tabs).size)
        assertTrue(OfflineRoutes.filter("period",listOf("month")))
        assertFalse(OfflineRoutes.filter("token",listOf("abc")))
        assertFalse(OfflineRoutes.filter("project",listOf("a","b")))
    }
}
