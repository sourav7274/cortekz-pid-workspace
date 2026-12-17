import unittest

import pymupdf

from app.drawings import VIEW_MAX, render_view


class RenderViewTests(unittest.TestCase):
    def setUp(self):
        self.document = pymupdf.open()
        self.page = self.document.new_page(width=1191, height=842)

    def tearDown(self):
        self.document.close()

    def size(self, png: bytes):
        pixmap = pymupdf.Pixmap(png)
        return pixmap.width, pixmap.height

    def test_visible_area_is_rendered_at_requested_width(self):
        width, height = self.size(render_view(self.page, (0.25, 0.25, 0.5, 0.5), 1600))
        self.assertEqual(width, 1600)
        self.assertAlmostEqual(height / width, 842 / 1191, places=2)

    def test_tall_area_is_capped(self):
        width, height = self.size(render_view(self.page, (0.0, 0.0, 0.01, 1.0), 2000))
        self.assertLessEqual(height, VIEW_MAX + 1)
        self.assertLess(width, 2000)


if __name__ == "__main__":
    unittest.main()
