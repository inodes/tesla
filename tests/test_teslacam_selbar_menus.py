#!/usr/bin/env python3
"""test_teslacam_selbar_menus.py - the bar over the TeslaCam list is three menus (Select, Move, Delete), not a row of buttons (checked as text; the page needs a browser).

    python3 -m unittest tests/test_teslacam_selbar_menus.py
"""
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


class SelbarMenusTest(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(HERE, "..", "Tools", "lib", "app_ui", "app.js"), encoding="utf-8") as f:
            self.js = f.read()

    def test_three_menus(self):
        for m in ('mnu("sel","Select"', 'mnu("mv","Move"', 'mnu("del","Delete"'):
            self.assertIn(m, self.js)

    def test_no_loose_move_and_delete_buttons(self):
        self.assertNotIn('class="btn sm bad" data-ka="delete|', self.js)
        self.assertNotIn('class="btn sm" data-ka="move|', self.js)
        self.assertNotIn('<span class="sub" style="margin-left:6px">Select:</span>', self.js)

    def test_the_actions_still_carry_their_data(self):
        for a in ('data-ka="move|${r}|${t}"', 'data-ka="delete|${r}"', 'data-ka="purge|"', 'data-sset="all"', 'data-sset="done"'):
            self.assertIn(a, self.js)

    def test_all_days_ticks_every_date_not_just_the_range(self):
        self.assertIn('data-sset="days"', self.js)
        self.assertIn('"All days"', self.js)
        self.assertIn('if(w==="days")', self.js)
        self.assertIn("poolOf(false)", self.js)

    def test_move_says_how_many_clips_stay_behind(self):
        self.assertIn("not selected</span>", self.js)

    def test_checking_bar_is_not_repeated_on_every_drive_row(self):
        self.assertNotIn("Waiting to be checked", self.js)
        self.assertNotIn("Part of the check shown", self.js)
        self.assertNotIn("if(!run&&checking)return{tx:chkFull", self.js)

    def test_update_menu_runs_one_part_at_a_time(self):
        self.assertIn('mnu("upd","Update"', self.js)
        self.assertIn('data-upd="log"', self.js)
        self.assertIn("PSTEPS.map(x=>{const n=upN(x[0])", self.js)
        self.assertIn("upd(b.dataset.upd)", self.js)

    def test_the_card_grid_keeps_unchanged_cards_when_drawn_again(self):
        self.assertIn('morph($("#tb"),(days.length', self.js)
        self.assertNotIn('$("#tb").innerHTML=(days.length', self.js)

    def test_an_update_says_what_it_did_in_words(self):
        self.assertIn('"telemetry for "+m', self.js)
        self.assertNotIn("Read what was missing", self.js)

    def test_time_left_and_percent_of_a_read_come_from_the_server_when_it_has_them(self):
        self.assertIn("j.step_eta!=null", self.js)
        self.assertIn("j.step_pct!=null?j.step_pct", self.js)

    def test_an_event_with_no_video_of_its_own_says_where_the_footage_of_its_time_is(self):
        self.assertIn("const noVid=v=>", self.js)
        self.assertIn('n?n+" min of video":noVid(v)', self.js)

    def test_a_park_card_with_no_event_video_uses_the_parks_footage_for_its_picture(self):
        self.assertIn("the card is the park's, so its picture and minutes are the park's footage", self.js)
        self.assertIn('h.replace(\'<div class="noimg"></div>\',stCycle(cr,', self.js)

    def test_move_and_delete_only_with_a_selection(self):
        self.assertIn("if(items.length){\n        const fd=", self.js)


if __name__ == "__main__":
    unittest.main()
