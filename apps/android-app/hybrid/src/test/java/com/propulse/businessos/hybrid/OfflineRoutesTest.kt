package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class OfflineRoutesTest {
    private val id="214dda3f-28d3-4330-beb8-286276012067"
    @Test fun whatsappSelectionQueriesKeepTheSameSavedWorkspace(){
        assertTrue(OfflineRoutes.filter("connectionId",listOf(id)))
        assertTrue(OfflineRoutes.filter("contactId",listOf(id)))
        assertTrue(OfflineRoutes.filter("waId",listOf("919876543210")))
        assertFalse(OfflineRoutes.filter("connectionId",listOf("other")))
        assertFalse(OfflineRoutes.filter("waId",listOf("../login")))
        assertFalse(OfflineRoutes.filter("waId",listOf("919876543210","919999999999")))
    }
    @Test fun unavailableServerPagesNeverReplaceTheSavedWorkspace(){
        val good="<html><body><main>Your projects</main><script src=\"/_next/static/app.js\"></script></body></html>"
        assertTrue(OfflineRoutes.cacheDocument(good))
        assertFalse(OfflineRoutes.cacheDocument(good.replace("Your projects","Unable to load this page")))
        assertFalse(OfflineRoutes.cacheDocument(good.replace("Your projects","Connection interrupted")))
        assertFalse(OfflineRoutes.cacheDocument(good.replace("Your projects","NEXT_REDIRECT")))
        assertFalse(OfflineRoutes.cacheDocument(good.replace("</html>","")))
    }
    @Test fun privateMediaUsesOnlyCanonicalUrls(){
        val pdf="/dashboard/quotations/$id/pdf"
        assertTrue(OfflineRoutes.cacheMedia(pdf,"view=1&_pdf=1798000000000"))
        assertFalse(OfflineRoutes.cacheMedia(pdf,"view=1&_pdf=1798000000000&document=agreement"))
        assertFalse(OfflineRoutes.cacheMedia(pdf,"view=1&_pdf=abc"))
        assertFalse(OfflineRoutes.cacheMedia("/dashboard/billing/$id/pdf","view=1&_pdf=1798000000000"))
        assertTrue(OfflineRoutes.cacheMedia(pdf,"version=3"))
        assertTrue(OfflineRoutes.cacheMedia("/dashboard/finance/invoices/$id/pdf",null))
        assertFalse(OfflineRoutes.cacheMedia(pdf,"version=0"))
        assertFalse(OfflineRoutes.cacheMedia(pdf,"version=3&token=other"))
        assertEquals(listOf("$pdf?view=1&version=3"),OfflineRoutes.documents("""<a href="$pdf?view=1&amp;version=3">PDF</a>"""))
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
    @Test fun menuRootsPrecedeDetailsAndFilters(){
        val other=OfflineRoutes.priority("/dashboard/finance?tab=payments")
        for(path in listOf("crm/leads","projects","quotations","whatsapp","execution/boq","finance"))
            assertTrue(OfflineRoutes.priority("/dashboard/$path")<other)
    }
    @Test fun includesChunksFromStreamAndDeduplicatesTags(){
        val html="""<script src="/_next/static/chunks/main.js"></script>
            <link href="/_next/static/chunks/base.css">
            <script>self.__next_f.push([1,"[\"static/chunks/main.js\",\"static/chunks/projects.js\"]"])</script>
            <a href="https://elsewhere.test/file.js">Other</a>"""
        assertEquals(setOf("/_next/static/chunks/main.js","/_next/static/chunks/base.css",
            "/_next/static/chunks/projects.js"),OfflineRoutes.assets(html))
    }
    @Test fun offlineEditorSelectionRequiresValidIdentifiers(){
        val boq="/dashboard/execution/boq"
        val quote="/dashboard/quotations/new"
        assertEquals(boq,OfflineRoutes.editorShell(boq,mapOf("open" to id,"mode" to "edit")))
        assertEquals(boq,OfflineRoutes.editorShell("$boq/new",mapOf("project" to id)))
        assertEquals(quote,OfflineRoutes.editorShell(quote,mapOf("lead" to id)))
        assertNull(OfflineRoutes.editorShell(boq,mapOf("open" to "unknown")))
        assertNull(OfflineRoutes.editorShell(boq,mapOf("open" to id,"mode" to "delete")))
        assertNull(OfflineRoutes.editorShell(quote,mapOf("customer" to id)))
        assertFalse(OfflineRoutes.filter("open",listOf(id,id)))
    }

    @Test fun cachesVisibleRegisterDetailsWithinTheirSection(){
        val root="/dashboard/execution/cutlist"
        val path="$root/$id/cutlist"
        val html="""<a href="$path">Open</a><a href="$path">More</a>
            <a href="/dashboard/projects/$id">Other</a><a href="$root/$id/delete">Delete</a>"""
        assertEquals(listOf(path),OfflineRoutes.registerLinks(root,html))
        assertTrue(OfflineRoutes.registerLinks("/dashboard/settings",html).isEmpty())
        assertTrue(OfflineRoutes.printable("/dashboard/reports/payments"))
        assertTrue(OfflineRoutes.printable(path))
        assertFalse(OfflineRoutes.printable("/dashboard/settings"))
        val proof="/dashboard/finance/payment-proofs/$id/file"
        assertTrue(OfflineRoutes.cacheMedia(proof,null))
        assertFalse(OfflineRoutes.cacheMedia(proof,"token=abc"))
        assertEquals(listOf(proof),OfflineRoutes.photos("""<a href="$proof">Open</a>"""))
        val photo="/dashboard/projects/$id/site/media/$id"
        assertEquals(listOf(photo),OfflineRoutes.photos("""<img src="$photo"><a href="$photo">View</a>"""))
    }
    @Test fun handlesCachedAudioVideoRanges(){
        assertEquals(2..5,PhoneImages.range("bytes=2-5",10))
        assertEquals(7..9,PhoneImages.range("bytes=-3",10))
        assertEquals(2..9,PhoneImages.range("bytes=2-",10))
        assertEquals(2..9,PhoneImages.range("bytes=2-17",10))
        for(header in listOf("bytes=10-","bytes=4-3","bytes=0-1,3-4","bytes=-0","bytes=-"))
            assertNull(PhoneImages.range(header,10))
    }
}
