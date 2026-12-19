package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import org.junit.Assert.*
import org.junit.Test

class RequestBodyTest {
    @Test fun openingFailureCanBeRetried() {
        val failure = IOException("offline")
        val thrown = assertThrows(RequestNotSubmitted::class.java) {
            writeRequestBody({ throw failure }, byteArrayOf(1))
        }
        assertSame(failure, thrown.cause)
    }

    @Test fun writeFailureIsNotSafeToRetry() {
        val failure = IOException("connection interrupted")
        val stream = object : OutputStream() {
            override fun write(value: Int) { throw failure }
        }
        val thrown = assertThrows(IOException::class.java) {
            writeRequestBody({ stream }, byteArrayOf(1))
        }
        assertSame(failure, thrown)
    }

    @Test fun closeFailureIsNotSafeToRetry() {
        val failure = IOException("connection closed")
        val stream = object : ByteArrayOutputStream() {
            override fun close() { throw failure }
        }
        val thrown = assertThrows(IOException::class.java) {
            writeRequestBody({ stream }, byteArrayOf(1))
        }
        assertSame(failure, thrown)
        assertArrayEquals(byteArrayOf(1), stream.toByteArray())
    }

    @Test fun sendsTheExactUtf8Body() {
        val stream = ByteArrayOutputStream()
        val bytes = "Hello ప్రపంచం".toByteArray(Charsets.UTF_8)
        writeRequestBody({ stream }, bytes)
        assertArrayEquals(bytes, stream.toByteArray())
    }
}
