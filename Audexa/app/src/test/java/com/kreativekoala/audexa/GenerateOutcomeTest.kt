package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.TopicEpisode
import com.kreativekoala.audexa.ui.topic.GenerateOutcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GenerateOutcomeTest {
    private fun ep(status: String, url: String? = null) = TopicEpisode(id = "t-2026-12-25-en", topicId = "t", date = "2026-12-25", status = status, audioUrl = url)

    @Test fun completedWithAudioIsSuccess() = assertNull(GenerateOutcome.failureCode(ep("completed", "https://x/a.mp3")))
    @Test fun polledFailedIsFailure() = assertEquals("generate_failed", GenerateOutcome.failureCode(ep("failed")))
    @Test fun stillGeneratingAfterPollIsTimeout() = assertEquals("generate_timeout", GenerateOutcome.failureCode(ep("generating")))
    @Test fun completedWithoutAudioIsNotSuccess() = assertEquals("generate_timeout", GenerateOutcome.failureCode(ep("completed", "")))
    @Test fun missingEpisodeIsNotSuccess() = assertEquals("generate_timeout", GenerateOutcome.failureCode(null))
}
