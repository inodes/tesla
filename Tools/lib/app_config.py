#!/usr/bin/env python3
"""app_config.py - the settings of the app, the drive report pages and the places lookups, read from the "app" block of config.json.

Nothing here is a secret. Every setting has a default below, so config.json only needs the values you want to change (see config.example.json for
the block). A change takes effect the next time the app or script reads it (the app re-reads config.json when its modified time changes).

  app.timezone                                     the car's home time zone (IANA name). UTC is the clock: everything is matched, ordered and compared in UTC, and this zone is only
                                                   used to turn the local clock times that Tessie's files and the dashcam's file names carry into UTC (and back for
                                                   display), daylight saving included
  app.clock.match_km / margin_km / reuse_hours     how the car's own clock is learned (lib/clip_clock.py): a minute of footage counts as evidence of the clock when its GPS lies
                                                   within match_km of the Tessie drive at that instant under the best offset and that beats the other offset by margin_km;
                                                   a minute with no evidence takes the nearest learned minute within reuse_hours (the car's clock stays put for days)
  app.map.tiles_base / style_light / style_dark   OpenFreeMap style URL base and the style used in light / dark mode (liberty = 3D, bright, positron, dark, fiord)
  app.map.places_max_lon                           places east of this longitude are left off the Places map (160 = no New Zealand)
  app.map.speed_colors / speed_over_color / autopilot_colors  the speed gradient (km/h -> colour stops, the last stop is the top of the scale, 130 km/h here as some Australian roads allow it; add stops (e.g. [140, "#4A148C"]) for a region with higher limits; faster than the last stop is speed_over_color, black) and the FSD / Autosteer / TACC / Manual colours of every route map
  app.map.network_colors                           colour of each charger network on the Places map (a network not listed gets a colour of its own)
  app.teslacam.moving_kmh / run_gap_s / gap_min_s / same_place_m / same_place_est_m / park_end_s / park_join_s / read_workers / days_newest_first / rows_newest_first / place_filters
                                                   the TeslaCam timeline: a minute is "moving" above this speed; clips this close (s) are one recording; a hole shorter than gap_min_s is not shown; no footage for longer than park_end_s (seconds, 6 h) at one place ends the session at its last drive (a night at home or in a hotel is not a row); park_join_s (seconds, 1 h): the pieces of one park the dashcam saw (it woke, slept, woke again) this close are one stop when the car stayed (the cameras see the same place);
                                                   a gap is "parked" when the car's last and next position are within same_place_m (same_place_est_m when one is a Sentry estimate);
                                                   clips read at once (CPU work, one process each); days_newest_first / rows_newest_first = the order of the day blocks and of the rows inside a day; place_filters = saved places that get a filter button on the TeslaCam page (an event or a parked recording at that place); suburb_lookup = label a video minute with the suburb whose OpenStreetMap boundary holds its GPS position (lib/suburb_lookup.py; one small request per suburb, ever), over the suburb the car wrote into the clip; ignore_places = saved places where a parked Recent recording or a Sentry event is left alone (no stills, nothing to update; it can only be deleted)
  app.review.refine_step_s / refine_pad_s / refine_conf        the second look at a sign (Read what is missing, "Checking signs"): a still this often, this long around it; a sign read at least this surely in more than one still is not looked at again
  app.fuel.auto_sync_hours                         how often the app looks for a newly published month of FuelCheck prices (0 = never)
  app.fuel.stale_days / refetch_hours              a fuel price more than stale_days from the date asked (or from today, for a later date) is out of date: the prices are
                                                   refreshed first (at most once a run, not again within refetch_hours), then the price shows its date
  app.review.end_kmh / end_s   signs are read from end_kmh (not min_kmh) in the last end_s seconds of a drive
  app.review.step_s / min_kmh / min_conf / workers / merge_s   reading speed-limit signs from a drive's video (Review tab); candidate_km / candidate_avg_kmh = the "Review candidates" button on Drives
  app.review.ring_cover / ring_redin   a round sign is kept only with a red ring this much of the way round (0-1) and a face no more than this red (0-1); see docs/SIGNS.md
  app.review.accel_min_pct / speed_min_kmh / speed_tol_kmh / steer_deg
                                                   the manual drive review (Review tab): an accelerator at or above accel_min_pct % is "pressed"; every lasting change
                                                   of speed_min_kmh or more with FSD on is a speed-change event (the page filters them, e.g. 100 -> 110; a speed within
                                                   speed_tol_kmh of the one asked for matches); the wheel moving steer_deg degrees around an FSD switch-off counts as steering
  app.review.exit_car_kmh / exit_gap_kmh           a sign read at exit_car_kmh or more that is exit_gap_kmh or more below the car's speed is marked "probably an exit or side road" (shown dimmed)
  app.review.sign_min_stills                       a sign of a colour class (not a speed limit) must be seen in this many stills of an event or it is taken as noise
  app.units.efficiency                              how energy use is shown: "kwh100" = kWh/100 km (the default), "whkm" = Wh/km
  app.review.works_gap_s                           a speed sign that differs from OpenStreetMap, within this many seconds of a road-work sign, is marked as a probably temporary limit
  app.review.traffic / traffic_conf / traffic_min_w   find the vehicles ahead in our own lane in each still (the Traffic lane under the telemetry): a small object detector run by OpenCV (no extra Python package);
                                                   traffic_conf = how sure it must be (0..1), traffic_min_w = narrower than this fraction of the picture is too far ahead to count
  app.review.traffic_model / traffic_model_url      the detector's model file (default <data>/models/yolov8n.onnx, about 6 MB) and where it is fetched from, once, when it is missing
  app.review.osm_fetch                             fetch a missing OpenStreetMap tile (major roads only, a few seconds) to compare a speed sign with the map's limit; off = only tiles already kept
  app.review.hi_px / hi_quality                    the big picture of each still of a review event (width in px, JPEG quality), cut from the full-size video frame while the video is there; 0 px = none
  app.review.event_before_s / event_after_s / max_event_stills
                                                   front-camera stills of one review event: one a second from event_before_s before to event_after_s after (thinned
                                                   to max_event_stills), each its own picture (from the kept stills, see app.stills)
  app.stills.width / quality / workers             one-second stills of the front-camera video (teslacam_stills.py): width in px, JPEG quality (ffmpeg -q:v, 2 best .. 31 worst), clips made at once
  app.stills.event_width / event_quality           the pictures kept around a Saved or Sentry event (30 s either side, from the camera that saw it; event_stills.py): width in px, JPEG quality
  app.stills.event_side_width / event_side_quality the other five cameras around an event (same 30 s, one a second); the main camera also gets a picture every half second within 10 s of the moment
  app.stills.thin_width / thin_quality             the size the stills of ordinary driving (no event, no sign) are made smaller to (stills_thin.py): width in px, JPEG quality
  app.event_shots.quality                         JPEG quality (ffmpeg -q:v, 2 best .. 31 worst) of the full-size pictures kept of a horn / Sentry event's moment (event_shots.py)
  app.keeper.background / stills / interval_s / pass_gap_s / play_wait_s read every connected TeslaCam drive in the background (the file log, the events, the telemetry, the one-second stills; lib/app_keeper.py):
                                                   on by default (false = off); stills = also make stills in the background (ffmpeg on the video; on by default, so a new drive gets its thumbnails first; false = only on request); how often (s) it looks for work; the least time (s) between two passes over the same drives; how long (s) it leaves the drives alone after video was last played
  app.drives.repark_max_km / repark_max_minutes    a drive shorter than both is a "re-park" (the car was shuffled), not a drive
  app.drives.repark_same_place_km                  a drive that starts and ends at the same address or saved place is a re-park up to this long (and repark_max_minutes); with no address to compare, the two ends within repark_same_place_m metres count as the same place
  app.drives.join_gap_s                            two drives of Tessie's with this many seconds or fewer between them (the car was put in Park for a moment: a pick-up, a drop-off, a gate), the second starting within repark_same_place_m metres of where the first ended, and the trip a round trip (join_round_trip_m). 0 turns it off: every Park is a stop
  app.drives.park_is_a_stop                        true: putting the car into Park (the telemetry says P within a minute of the stop) is a stop, however short, and keeps two of Tessie's drives apart whatever join_gap_s says; false: join_gap_s alone decides
  app.drives.join_round_trip_m                     a short stop only joins two drives when the second ends within this many metres of where the first began (a school pick-up and home again); a trip that goes on somewhere else keeps its stop. 0 (the default): any, as before. Tried at 500 on 3 Dec 2026: school pick-ups go on to another place, so only 18 of 173 joins stayed
  app.drives.long_highway_*                        a "long highway" drive (the Drives list's Long highway filter)
  app.drives.charge_window_minutes                 a charge within this long after / before a drive makes it "to charge" / "from charge"
  app.drives.range_days_shown                      how many days of a long date range the Drives list draws at once; "Show more days" adds the next 31
  app.drives.charger_name_m                        a stop, start or parked spell this close (m) to a charge that has just happened (or is happening) and is not at a saved place is named after the charger, exactly as the charge is stored
  app.drives.tessie_auto_sync_minutes              the app runs the Tessie drives and charges syncs by itself (sync_drives_all.sh, sync_charging_all.sh) a minute after it opens and then whenever the last one is older than this, one at a time and only when nothing else is busy; one cut short or failed is tried again after 5 min, doubling; default 60; 0 = only when you press Sync from Tessie
  app.drives.tessie_fresh_minutes                  after a Tessie sync this long ago, with nothing missing, the Drives page has no Sync from Tessie button (it shows when the last sync was)
  app.drives.low_battery_pct                       the "finished at N% or less" filter
  app.chargers.tesla_recheck_days                  Refresh on a Tesla tab: besides new, renamed and moved sites, every site not fetched in this many days is fetched again to see what changed inside it (stalls, power, hours, prices); 0 = every site
  app.chargers.tesla_workers                       Tesla fetches (Refresh and ./Tools/tesla chargers find --sync-tesla): browsers fetching sites at once; 1 fetches one site at a time
  app.places.stay_min_seconds                      a gap between real drives shorter than this is not a parked period
  app.places.save_radius_*                         radius suggested when saving an OpenStreetMap place: at least min_m, else far enough to reach every stop the car
                                                   recorded within cluster_m of the stop, plus margin_m
  app.reach.reserve_pct / image_px / shade_km / gaps_shade_km / idle_unload_min / pbf_url
                                                   the Places map's range shading: the share of the battery kept back (the shading shows where the car arrives with more than this), the size
                                                   of the picture laid over the map, minutes unused before the road network is let go from memory, and where the country's road data is fetched from
  app.nearby.*                                     OpenStreetMap lookups for "what is around here" (Overpass servers, time limits, Photon fallback)
  app.window.*                                     the native window size and the local web port
"""
import json
import os
import threading
import time

try:
    import tessie_api_common as _T
except ImportError:                      # imported as lib.app_config
    from lib import tessie_api_common as _T  # type: ignore

DEFAULTS = {
    "timezone": "Australia/Sydney",
    "clock": {"match_km": 0.5, "margin_km": 1.0, "reuse_hours": 36},
    "units": {"efficiency": "kwh100"},
    "map": {"tiles_base": "https://tiles.openfreemap.org/styles/", "style_light": "positron", "style_dark": "dark", "places_max_lon": 160,
            "speed_colors": [[0, "#1565C0"], [40, "#00ACC1"], [50, "#26C6DA"], [60, "#43A047"], [70, "#9CCC65"], [80, "#FDD835"], [90, "#FFB300"], [100, "#FB8C00"], [110, "#E53935"], [120, "#B71C1C"], [130, "#8E24AA"]],
            "speed_over_color": "#000000",
            "autopilot_colors": {"FSD": "#3b6cf6", "Autosteer": "#8b5cf6", "TACC": "#14b8a6", "Manual": "#94a3b8"},
            "network_colors": {"Tesla": "#e0201b", "Tesla Destination": "#f97316", "Chargefox": "#16a34a", "Evie": "#7c3aed", "EVX": "#eab308", "Exploren": "#db2777",
                              "NRMA": "#2563eb", "AmpCharge": "#84cc16", "Jolt": "#14b8a6", "BP Pulse": "#0891b2", "3rd-Party": "#6b7280", "WA EV Network": "#9333ea"}},
    "teslacam": {"moving_kmh": 3.0, "run_gap_s": 75, "gap_min_s": 120, "same_place_m": 300, "same_place_est_m": 800, "park_end_s": 21600, "park_join_s": 3600, "read_workers": 4, "days_newest_first": True, "rows_newest_first": False, "place_filters": ["Home"], "ignore_places": ["Home"], "suburb_lookup": True},
    "review": {"step_s": 1.0, "min_kmh": 30.0, "end_kmh": 10.0, "end_s": 180, "min_conf": 50.0, "ring_cover": 0.8, "ring_redin": 0.3, "workers": 3, "merge_s": 12.0, "crop_px": 640, "refine_step_s": 0.2, "refine_pad_s": 2.0, "refine_conf": 85.0, "candidate_km": 20, "candidate_avg_kmh": 60,
               "accel_min_pct": 5, "speed_min_kmh": 5, "speed_tol_kmh": 6,
               "event_before_s": 12, "event_after_s": 15, "max_event_stills": 40, "hi_px": 1400, "hi_quality": 82, "exit_car_kmh": 90, "exit_gap_kmh": 20, "sign_min_stills": 2, "works_gap_s": 40, "osm_fetch": True, "traffic": True, "traffic_conf": 0.35, "traffic_min_w": 0.015, "traffic_model": "", "traffic_model_url": "https://huggingface.co/unity/inference-engine-yolo/resolve/main/models/yolov8n.onnx", "steer_deg": 15},
    "stills": {"width": 400, "quality": 6, "workers": 3, "thin_width": 240, "thin_quality": 10, "event_width": 1280, "event_quality": 3, "event_side_width": 800, "event_side_quality": 4},
    "event_shots": {"quality": 2},
    "fuel": {"auto_sync_hours": 12, "stale_days": 7, "refetch_hours": 6},
    "keeper": {"background": True, "stills": True, "interval_s": 20, "pass_gap_s": 300, "play_wait_s": 30},
    "drives": {"repark_max_km": 0.05, "repark_same_place_km": 0.3, "repark_same_place_m": 50, "repark_max_minutes": 10, "join_gap_s": 120, "join_round_trip_m": 0, "park_is_a_stop": True,
               "long_highway_km": 30, "long_highway_fast_kmh": 90, "long_highway_fast_minutes": 10,
               "charge_window_minutes": 30, "charger_name_m": 300, "range_days_shown": 31, "low_battery_pct": 20, "tessie_auto_sync_minutes": 60, "tessie_fresh_minutes": 60},
    "chargers": {"tesla_recheck_days": 1, "tesla_workers": 2},
    "places": {"stay_min_seconds": 120, "save_radius_min_m": 100, "save_radius_margin_m": 25, "save_radius_cluster_m": 250},
    "reach": {"reserve_pct": 10, "image_px": 800, "shade_km": 8, "gaps_shade_km": 15, "idle_unload_min": 15, "pbf_url": "https://download.geofabrik.de/australia-oceania/australia-latest.osm.pbf"},
    "nearby": {"overpass_endpoints": ["https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter",
                                      "https://overpass.openstreetmap.fr/api/interpreter", "https://lz4.overpass-api.de/api/interpreter",
                                      "https://overpass-api.de/api/interpreter"],
               "overpass_total_timeout_s": 20, "overpass_server_timeout_s": 8,
               "photon_url": "https://photon.komoot.io/reverse", "photon_limit": 50},
    "window": {"width": 1440, "height": 940, "port": 8765},
}
_lock = threading.Lock()
_cache = {"mtime": None, "path": None, "val": None}


def path():
    return _T.resolve_config_path()


def _merge(base, over):
    out = {}
    for k, v in base.items():
        o = over.get(k) if isinstance(over, dict) else None
        out[k] = _merge(v, o) if isinstance(v, dict) and isinstance(o, dict) else (o if o is not None and not isinstance(v, dict) else v)
    return out


def settings():
    """All settings, defaults filled in. Re-read when config.json changes (looked at most once a second: a page build asks tens of thousands of times)."""
    now = time.monotonic()
    if _cache["val"] is not None and now - _cache.get("checked", -9.0) < 1.0:
        return _cache["val"]
    _cache["checked"] = now
    p = path()
    try:
        mt = os.stat(p).st_mtime
    except OSError:
        mt = None
    with _lock:
        if _cache["val"] is not None and _cache["mtime"] == mt and _cache["path"] == p:
            return _cache["val"]
        raw = {}
        if mt is not None:
            try:
                with open(p, "r", encoding="utf-8") as f:
                    raw = (json.load(f) or {}).get("app") or {}
            except Exception:
                raw = {}
        _cache.update(mtime=mt, path=p, val=_merge(DEFAULTS, raw if isinstance(raw, dict) else {}))
        return _cache["val"]


def get(dotted, default=None):
    """get("drives.repark_max_km")"""
    v = settings()
    for k in dotted.split("."):
        if not isinstance(v, dict) or k not in v:
            return default
        v = v[k]
    return v
