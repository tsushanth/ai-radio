package com.kreativekoala.audexa.i18n

import com.kreativekoala.audexa.util.CategoryTitles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Server-written text is shown through string resources: category names map to a resource that exists in every shipped language.
 */
class ServerContentLocalizationTest {
    private val en = StringResources.default
    private val allFolders = StringResources.localeFolders

    @Test fun everyBackendCategoryHasATitleInEveryLanguage() {
        val ids = listOf("news", "technology", "business", "science", "lifestyle", "entertainment", "sports")
        for (id in ids) assertNotNull("no category string for $id", CategoryTitles.resFor(id))
        assertNull(CategoryTitles.resFor("general"))
        for (folder in allFolders + "values") {
            val s = if (folder == "values") en else StringResources.load(folder)
            for (id in ids) assertTrue("$folder is missing category_$id", !s.strings["category_$id"].isNullOrBlank())
            // No two categories share a title in one language (a row of chips must be distinguishable).
            assertEquals("$folder has duplicate category titles", ids.size, ids.map { s.strings["category_$it"] }.toSet().size)
        }
    }

    @Test fun radioChatAndVoiceMessagesExistInEveryLanguage() {
        val keys = listOf("radio_topic_placeholder", "chat_you", "chat_listener", "chat_blocked_language", "chat_blocked_phone",
            "chat_blocked_email", "chat_blocked_id", "chat_blocked_card", "radio_request_queued", "voice_on_device_button",
            "kokoro_err_checksum", "kokoro_err_rename", "kokoro_err_unknown", "kokoro_err_download")
        for (folder in allFolders) {
            val s = StringResources.load(folder)
            for (k in keys) assertTrue("$folder is missing $k", !s.strings[k].isNullOrBlank())
        }
    }
}
