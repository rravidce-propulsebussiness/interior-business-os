package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class RequestBodyTest {
    private val body =
        """{"body":"Hello ప్రపంచం 😀"}""".toByteArray(Charsets.UTF_8)

    private fun networkFailures(): List<IOException> = listOf(
        IOException("transport failure"),
        ConnectException("connection failure"),
        UnknownHostException("name resolution failure"),
        SocketTimeoutException("transport timeout"),
    )

    private class RecordingStream(
        private val writeFailure: IOException? = null,
        private val failAfterBytes: Int = Int.MAX_VALUE,
        private val closeFailure: IOException? = null,
    ) : OutputStream() {
        private val accepted = ByteArrayOutputStream()

        var closed = false
            private set

        override fun write(value: Int) {
            if (writeFailure != null && accepted.size() >= failAfterBytes) {
                throw writeFailure
            }
            accepted.write(value)
        }

        override fun close() {
            closed = true
            if (closeFailure != null) throw closeFailure
        }

        fun bytes(): ByteArray = accepted.toByteArray()
    }

    @Test
    fun openingIOExceptionProducesThePreBodyMarker() {
        for (failure in networkFailures()) {
            var opens = 0
            var guardCalled = false

            val thrown = assertThrows(RequestNotSubmitted::class.java) {
                writeRequestBody(
                    {
                        opens++
                        throw failure
                    },
                    body,
                ) {
                    guardCalled = true
                }
            }

            assertSame(failure, thrown.cause)
            assertEquals(1, opens)
            assertFalse(guardCalled)
        }
    }

    @Test
    fun nonIoOpeningFailureIsNotClassifiedAsRetryable() {
        val failure = IllegalStateException("workspace retired")
        var guardCalled = false

        val thrown = assertThrows(IllegalStateException::class.java) {
            writeRequestBody({ throw failure }, body) {
                guardCalled = true
            }
        }

        assertSame(failure, thrown)
        assertFalse(guardCalled)
    }

    @Test
    fun writeFailuresIncludingNetworkTypesKeepOutcomeUnknown() {
        for (failure in networkFailures()) {
            for (acceptedBytes in listOf(0, 2)) {
                val stream = RecordingStream(
                    writeFailure = failure,
                    failAfterBytes = acceptedBytes,
                )
                var guardCalls = 0

                val thrown = assertThrows(IOException::class.java) {
                    writeRequestBody({ stream }, body) {
                        guardCalls++
                        assertArrayEquals(byteArrayOf(), stream.bytes())
                    }
                }

                assertSame(failure, thrown)
                assertFalse(thrown is RequestNotSubmitted)
                assertEquals(1, guardCalls)
                assertArrayEquals(body.copyOf(acceptedBytes), stream.bytes())
                assertTrue(stream.closed)
            }
        }
    }

    @Test
    fun closeFailuresIncludingNetworkTypesKeepOutcomeUnknown() {
        for (failure in networkFailures()) {
            val stream = RecordingStream(closeFailure = failure)
            var guardCalls = 0

            val thrown = assertThrows(IOException::class.java) {
                writeRequestBody({ stream }, body) {
                    guardCalls++
                    assertArrayEquals(byteArrayOf(), stream.bytes())
                }
            }

            assertSame(failure, thrown)
            assertFalse(thrown is RequestNotSubmitted)
            assertEquals(1, guardCalls)
            assertArrayEquals(body, stream.bytes())
            assertTrue(stream.closed)
        }
    }

    @Test
    fun postOpenGuardFailureNeverSuppliesBodyBytes() {
        val failures: List<Exception> = listOf(
            IllegalStateException("workspace retired"),
            ConnectException("guard failed"),
            UnknownHostException("guard failed"),
        )

        for (failure in failures) {
            val stream = RecordingStream()
            var opens = 0
            var guardCalls = 0

            val thrown = assertThrows(Exception::class.java) {
                writeRequestBody(
                    {
                        opens++
                        stream
                    },
                    body,
                ) {
                    guardCalls++
                    throw failure
                }
            }

            assertSame(failure, thrown)
            assertFalse(thrown is RequestNotSubmitted)
            assertEquals(1, opens)
            assertEquals(1, guardCalls)
            assertArrayEquals(byteArrayOf(), stream.bytes())
            assertTrue(stream.closed)
        }
    }

    @Test
    fun writeFailureRemainsPrimaryWhenClosingAlsoFails() {
        val writeFailure = ConnectException("write interrupted")
        val closeFailure = UnknownHostException("close interrupted")
        val stream = RecordingStream(
            writeFailure = writeFailure,
            failAfterBytes = 2,
            closeFailure = closeFailure,
        )

        val thrown = assertThrows(IOException::class.java) {
            writeRequestBody({ stream }, body) {}
        }

        assertSame(writeFailure, thrown)
        assertFalse(thrown is RequestNotSubmitted)
        assertEquals(1, thrown.suppressed.size)
        assertSame(closeFailure, thrown.suppressed.single())
        assertArrayEquals(body.copyOf(2), stream.bytes())
        assertTrue(stream.closed)
    }

    @Test
    fun sendsTheExactUtf8BodyOnlyAfterTheGuard() {
        val stream = RecordingStream()
        var opened = false
        var guardCalls = 0

        writeRequestBody(
            {
                opened = true
                stream
            },
            body,
        ) {
            guardCalls++
            assertTrue(opened)
            assertFalse(stream.closed)
            assertArrayEquals(byteArrayOf(), stream.bytes())
        }

        assertEquals(1, guardCalls)
        assertArrayEquals(body, stream.bytes())
        assertTrue(stream.closed)
    }
}
