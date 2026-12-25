package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectRouteBoundaryTest {
    private val id="11111111-1111-4111-8111-111111111111"

    @Test fun decodedOrCollapsedAliasesCannotSelectADifferentViewFromTheRawRuntimePath() {
        // Native routing and the shared runtime must agree on raw pathname
        // positions. Android pathSegments decodes escapes and skips empties.
        val paths=listOf(
            "/%64ashboard/projects/$id",
            "/dashboard/%70rojects/$id",
            "/dashboard//projects/$id",
            "/dashboard/projects//$id",
            "/dashboard/projects/$id//payments",
            "/dashboard/projects/$id/%70ayments",
            "/dashboard/projects/$id/timeline/extra"
        )
        for(path in paths) {
            val uri=Uri.parse("https://example.org$path")
            assertNull(path,ProjectWorkspaces.module(uri))
            assertNull(path,ModuleRuntime.module(uri,true))
        }
        assertEquals(ProjectWorkspaces.PREFIX+id,
            ModuleRuntime.module(Uri.parse("https://example.org/dashboard/projects/$id/payments"),true))
    }
}
