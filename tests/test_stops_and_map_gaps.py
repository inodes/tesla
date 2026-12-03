"""A stop is a stop (Park, however short): Tessie's drives are not joined by default, the cards show it, and a gap in a route map is grey with a red ? when small."""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "Tools", "lib"))
JS = open(os.path.join(HERE, "..", "Tools", "lib", "app_ui", "app.js"), encoding="utf-8").read()

import app_config  # noqa: E402
import app_data  # noqa: E402


class Stops(unittest.TestCase):
    def _pair(self, end_lat, end_lon):
        a = dict(id="a", t0=0, t1=100, lat=1.0, lon=1.0, lat1=1.01, lon1=1.0, km=1, kwh=1, min=1)
        b = dict(id="b", t0=100, t1=200, lat=1.01, lon=1.0, lat1=end_lat, lon1=end_lon, km=1, kwh=1, min=1)
        return [a, b]

    def test_a_short_stop_on_a_round_trip_is_one_drive(self):              # a school pick-up and home again
        self.assertEqual(app_config.DEFAULTS["drives"]["join_gap_s"], 120)
        self.assertEqual(app_config.DEFAULTS["drives"]["join_round_trip_m"], 0)
        self.assertEqual(len(app_data.join_short_stops(self._pair(1.0, 1.0001), 120, 50, 500)), 1)

    def test_a_short_stop_on_the_way_somewhere_else_is_a_stop(self):       # an airport, a hotel
        self.assertEqual(len(app_data.join_short_stops(self._pair(1.05, 1.05), 120, 50, 500)), 2)

    def test_putting_the_car_into_park_is_a_stop(self):
        self.assertTrue(app_config.DEFAULTS["drives"]["park_is_a_stop"])
        two = self._pair(1.0, 1.0001)
        self.assertEqual(len(app_data.join_short_stops(two, 120, 50, 0, lambda a, b: True)), 2)       # Park: two drives
        self.assertEqual(len(app_data.join_short_stops(two, 120, 50, 0, lambda a, b: False)), 1)      # stayed in Drive: one
        self.assertEqual(len(app_data.join_short_stops(two, 120, 50, 0, lambda a, b: None)), 1)       # the telemetry cannot tell: one, as before

    def test_the_round_trip_rule_can_be_turned_off(self):
        self.assertEqual(len(app_data.join_short_stops(self._pair(1.05, 1.05), 120, 50, 0)), 1)
        self.assertEqual(len(app_data.join_short_stops(self._pair(1.0, 1.0), 0, 50, 500)), 2)

    def test_two_of_tessies_drives_get_a_stop_card_between_them(self):
        self.assertIn('out.push({id:"stop:"+x.id,kind:"parked"', JS)
        self.assertIn('it.stop?""', JS)                 # a stop card says nothing about video it does not need


class MapGaps(unittest.TestCase):
    def test_a_gap_in_the_route_is_grey(self):
        self.assertIn('["==",["get","miss"],1],"#9ca3af"', JS)
        self.assertIn("miss:gap?1:0", JS)

    def test_a_small_gap_has_a_red_question_mark_like_the_horn(self):
        self.assertIn("const GAPQ=180", JS)
        self.assertIn('<div class="mpin ev"><span>?</span></div>', JS)


if __name__ == "__main__":
    unittest.main()
