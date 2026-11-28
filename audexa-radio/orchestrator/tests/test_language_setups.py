"""
Language setups of the radio orchestrator: the nine languages that had none (ru id tr ar vi bn ur fil sw) have Edge voices and names,
and an unknown language is an error instead of a silent Spanish voice. Imports only the two small modules (no web stack needed).
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from edge_tts_client import EDGE_TTS_VOICES, get_edge_voices_for_language  # noqa: E402
from prompts import _language_name  # noqa: E402

NINE = ["ru", "id", "tr", "ar", "vi", "bn", "ur", "fil", "sw"]


class LanguageSetupTests(unittest.TestCase):
    def test_nine_new_languages_have_one_male_and_one_female_voice_in_their_own_locale(self):
        for lang in NINE:
            v = get_edge_voices_for_language(lang)
            self.assertTrue(v["male"] and v["female"], lang)
            for name in v["male"] + v["female"]:
                self.assertTrue(name.startswith(f"{lang}-"), (lang, name))
                self.assertTrue(name.endswith("Neural"), (lang, name))

    def test_nine_new_languages_have_a_script_language_name(self):
        for lang in NINE:
            self.assertNotEqual(_language_name(lang), lang, lang)
        self.assertEqual(_language_name("fil"), "Filipino")
        self.assertEqual(_language_name("ru"), "Russian")

    def test_unknown_language_is_an_error_not_spanish(self):
        with self.assertRaises(ValueError):
            get_edge_voices_for_language("xx")
        self.assertNotIn("xx", EDGE_TTS_VOICES)

    def test_existing_languages_are_unchanged(self):
        self.assertEqual(get_edge_voices_for_language("es")["female"][0], "es-MX-DaliaNeural")
        self.assertEqual(get_edge_voices_for_language("hi")["male"], ["hi-IN-MadhurNeural"])


if __name__ == "__main__":
    unittest.main()
