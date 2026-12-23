package com.kreativekoala.audexa.i18n

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.ServerRejectMessages
import com.kreativekoala.audexa.ask.AskFailure
import com.kreativekoala.audexa.ask.AskFailureKind
import com.kreativekoala.audexa.ask.AskReasonStrings
import com.kreativekoala.audexa.ask.AskReasons
import com.kreativekoala.audexa.ui.onboarding.withLocale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** The Ask reason strings resolve through Android's resources: English matches the server word for word; every locale is translated. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class AskReasonStringsTest {
    private val app: Context get() = ApplicationProvider.getApplicationContext()
    private fun ctx(tag: String) = app.withLocale(Locale.forLanguageTag(tag))
    private fun reason(code: String) = AskFailure(AskFailureKind.REFUSED, "SERVER ENGLISH", code)

    @Test fun everyReasonCodeHasAString() {
        for (code in AskReasons.ALL) assertNotNull(code, AskReasonStrings.reasonRes(code))
    }

    @Test fun englishWordingIsIdenticalToTheServers() {
        val server = ServerRejectMessages.load()
        assumeTrue("backend source not in this checkout", server != null)
        val en = ctx("en")
        for ((code, text) in server!!) assertEquals(code, text, AskReasonStrings.text(en, reason(code)))
    }

    @Test fun portugueseShowsTheTranslationNotTheServerEnglish() {
        val pt = ctx("pt-BR")
        assertEquals(
            "Os apresentadores falam de notícias e eventos recentes. Tente uma notícia, um jogo, um lançamento ou outro acontecimento atual.",
            AskReasonStrings.text(pt, reason("not_news"))
        )
        assertEquals("Descreva o evento ou a pergunta com pelo menos 8 caracteres.", AskReasonStrings.text(pt, reason("too_short")))
        assertEquals("Seu episódio está pronto: X", pt.getString(R.string.ask_notify_ready, "X"))
    }

    /** Every shipped locale has its own text for every reason and both notification lines (not the English fallback). */
    @Test fun everyLocaleTranslatesEveryReason() {
        val en = ctx("en")
        val ids = AskReasons.ALL.mapNotNull { AskReasonStrings.reasonRes(it) }.distinct() + R.string.ask_notify_failed
        val tags = StringResources.localeFolders.map { folderToTag(it) }
        assertEquals(29, tags.size)
        val problems = mutableListOf<String>()
        for (tag in tags) {
            val c = ctx(tag)
            for (id in ids) {
                val name = app.resources.getResourceEntryName(id)
                val args = if (name == "ask_reason_too_short" || name == "ask_reason_too_long") arrayOf<Any>(8) else emptyArray()
                if (c.getString(id, *args) == en.getString(id, *args)) problems += "$tag/$name"
            }
            assertNotEquals("$tag ready line", en.getString(R.string.ask_notify_ready, "T"), c.getString(R.string.ask_notify_ready, "T"))
        }
        assertTrue("untranslated: $problems", problems.isEmpty())
    }

    @Test fun unknownCodeShowsServerSentenceAndNoSentenceShowsTheKindString() {
        val pt = ctx("pt-BR")
        assertEquals("SERVER ENGLISH", AskReasonStrings.text(pt, AskFailure(AskFailureKind.REFUSED, "SERVER ENGLISH", "new_code")))
        assertEquals(pt.getString(R.string.ask_err_refused), AskReasonStrings.text(pt, AskFailure(AskFailureKind.REFUSED, null, null)))
    }

    private fun folderToTag(folder: String): String {
        val q = folder.removePrefix("values-")
        return when {
            q.startsWith("b+") -> q.removePrefix("b+").replace('+', '-')
            q.contains("-r") -> q.replace("-r", "-")
            q == "in" -> "id"
            else -> q
        }
    }
}
