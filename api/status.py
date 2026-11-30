import json
from http.server import BaseHTTPRequestHandler

EXERCISES = [
    {"id": "squat", "name": "Squat"},
    {"id": "pushup", "name": "Push-up"},
    {"id": "situp", "name": "Sit-up"},
    {"id": "bicep_curl", "name": "Bicep Curl"},
    {"id": "lateral_raise", "name": "Lateral Raise"},
    {"id": "overhead_press", "name": "Overhead Press"},
    {"id": "leg_raise", "name": "Leg Raise"},
    {"id": "knee_raise", "name": "Knee Raise"},
    {"id": "knee_press", "name": "Knee Press"},
    {"id": "crunch", "name": "Crunch"},
    {"id": "pullup", "name": "Pull-up"},
]


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({
            "brand": "Aurex",
            "exercise": "squat",
            "exercise_name": "Squat",
            "count": 0,
            "angle": None,
            "stage": None,
            "camera_error": None,
            "exercises": EXERCISES,
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
