"""
Golden Axe 3D Local Web Server.
Multi-threaded static HTTP server with Cache-Control: no-store for instant asset updates
(all hero voices are pre-generated realistic .wav files played locally—zero realtime LLM/API calls).
"""
import http.server
import os

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))


class GoldenAxeHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()


if __name__ == '__main__':
    port = int(os.environ.get('PORT', '8080'))
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', port), GoldenAxeHandler)
    print(f'GoldenAxeWeb server ready on http://127.0.0.1:{port} (local pre-generated voice .wav mode)', flush=True)
    httpd.serve_forever()
