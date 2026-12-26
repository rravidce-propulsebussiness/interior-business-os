package com.propulse.businessos.hybrid

import java.io.IOException
import java.io.OutputStream

/** Stream acquisition failed before the application supplied any body bytes. */
internal class RequestNotSubmitted(cause: IOException) :
    IOException("Request body was not submitted", cause)

/**
 * Only acquisition of the stream may produce the pre-body retry marker.
 * Guard, write and close failures retain their original uncertainty.
 */
internal fun writeRequestBody(
    open: () -> OutputStream,
    body: ByteArray,
    beforeWrite: () -> Unit,
) {
    val output = try {
        open()
    } catch (error: IOException) {
        throw RequestNotSubmitted(error)
    }

    output.use {
        beforeWrite()
        it.write(body)
    }
}
