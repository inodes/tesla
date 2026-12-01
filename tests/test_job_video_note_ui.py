"""The note under a clip job does not claim videos cannot play: the job stops the videos that were playing, but the server still serves a video asked for during it."""
import os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "..", "Tools", "lib", "app_ui", "app.js"), encoding="utf-8") as f:
    JS = f.read()


class JobNoteTest(unittest.TestCase):
    def test_wording(self):
        self.assertNotIn("Videos cannot play while this reads", JS)
        self.assertNotIn("videos cannot play until it has finished", JS)
        self.assertNotIn("Videos were stopped to give", JS)           # the old wording read as a fault
        self.assertNotIn("has been paused so this can finish faster", JS)      # "this" named nothing
        self.assertNotIn("A video you start now may stutter", JS)         # "this job is using the drive": it said nothing a person could use
        self.assertNotIn("Any playing video was stopped because", JS)
        self.assertNotIn("Videos are paused while", JS)
        self.assertEqual(JS.count("Video is paused until this finishes; a video you play now may stutter."), 2)      # the bar over a clip and the note under the job


if __name__ == "__main__":
    unittest.main()
