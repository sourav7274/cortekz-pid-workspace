import unittest

from app.extraction import parse_reply
from app.tags import check, describe, is_instrument_tag


class TagDictionaryTests(unittest.TestCase):
    def test_letter_codes_read_as_plain_english(self):
        self.assertEqual(describe("PAHH"), "Pressure alarm high-high")
        self.assertEqual(describe("PIT"), "Pressure indicating transmitter")
        self.assertEqual(describe("LIC"), "Level indicating controller")
        self.assertEqual(describe("ZSL"), "Position switch low")
        self.assertEqual(describe("LV"), "Level control valve")
        self.assertEqual(describe("SDV"), "Shutdown valve")
        self.assertEqual(describe("I"), "Interlock")
        self.assertIsNone(describe("QQZ"))
        self.assertIsNone(describe("N"))

    def test_check_flags_tags_worth_a_second_look(self):
        self.assertIsNone(check("PSV-30103A"))
        self.assertIsNone(check("lt-30111"))
        self.assertEqual(check("NQ-30101"), "Unknown letter code")
        self.assertEqual(check("PIT30101"), "Unusual tag format")
        self.assertEqual(check("30102"), "No letter code")

    def test_replies_drop_bare_numbers(self):
        self.assertFalse(is_instrument_tag("30102"))
        self.assertFalse(is_instrument_tag("TBA"))
        self.assertTrue(is_instrument_tag("PIT 30101"))
        valid, dropped = parse_reply('{"instruments":[{"tag":"30102","bbox":[0,0,1,1]},{"tag":"I-30102","bbox":[0,0,1,1]}]}')
        self.assertEqual([item.tag for item in valid], ["I-30102"])
        self.assertEqual(dropped, 1)

    def test_saved_rows_keep_any_tag(self):
        from app.review import ReviewRow
        row = ReviewRow(id="r1", tag="30102", original_tag="30102", bbox=(0.1, 0.1, 0.2, 0.2), page=1, regions=[1],
                        status="pending", source="live")
        self.assertEqual(row.tag, "30102")


if __name__ == "__main__":
    unittest.main()
