package com.propulse.businessos.hybrid

import java.io.IOException
import java.io.OutputStream

/** Opening the stream failed before the application supplied any body bytes. */
internal class RequestNotSubmitted(cause: IOException) :
    IOException("Request body was not submitted", cause)

/** Do not classify write or close failures as safe retries: the provider may
 * already have received the complete request when either operation throws.
 */
internal fun writeRequestBody(open: () -> OutputStream, body: ByteArray) {
    val output = try {
        open()
    } catch (error: IOException) {
        throw RequestNotSubmitted(error)
    }
    output.use { it.write(body) }
}
