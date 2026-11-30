import json
from http.server import BaseHTTPRequestHandler


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length) or b"{}")
        exercise = payload.get("exercise")
        valid = {
            "squat", "pushup", "situp", "bicep_curl", "lateral_raise",
            "overhead_press", "leg_raise", "knee_raise", "knee_press",
            "crunch", "pullup",
        }
        if exercise not in valid:
            body = b'{"error":"Unknown exercise"}'
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        body = b'{"ok":true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
