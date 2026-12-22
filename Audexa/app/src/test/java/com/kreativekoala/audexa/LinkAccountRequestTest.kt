package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.remote.LinkAccountRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The Daily Brief link stopped working an hour after linking because the server never got a refresh token. The link body now carries the
 * Google server auth code, which the server trades for one. Same Json settings as NetworkModule.
 */
class LinkAccountRequestTest {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    @Test
    fun linkBodyCarriesTheServerAuthCode() {
        val body = json.parseToJsonElement(json.encodeToString(
            LinkAccountRequest(provider = "google", email = "a@b.co", accessToken = "acc", serverAuthCode = "fake-server-code")
        )).jsonObject
        assertEquals("fake-server-code", body["server_auth_code"]!!.jsonPrimitive.content)
        assertEquals("acc", body["access_token"]!!.jsonPrimitive.content)
    }

    @Test
    fun withoutACodeTheFieldIsNullWhichTheServerAccepts() {
        val body = json.parseToJsonElement(json.encodeToString(
            LinkAccountRequest(provider = "google", email = "a@b.co", accessToken = "acc")
        )).jsonObject
        assertEquals(JsonNull, body["server_auth_code"])
    }
}
