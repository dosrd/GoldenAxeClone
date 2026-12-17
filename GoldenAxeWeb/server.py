"""
Battle Axe 3D local web server.
Multi-threaded static HTTP server. Code is never cached, so edits show up on reload; large
assets are revalidated, so an unchanged model is not downloaded again
(all hero voices are pre-generated realistic .wav files played locally—zero realtime LLM/API calls).
"""
import errno
import http.client
import http.server
import os
import re
import sys
import time

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# Assets under these folders are big and change rarely: the browser may keep its copy but
# must ask each time whether the file has changed (answered with a cheap 304 when it has not).
REVALIDATED = ('/assets/', '/vendor/')

CHUNK = 256 * 1024
CLIENT_GONE = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)


class Piece:
    """Part of a file, read like a whole one."""
    def __init__(self, path, start, length):
        self.file = open(path, 'rb')
        self.file.seek(start)
        self.left = length

    def read(self, size):
        data = self.file.read(min(size, self.left))
        self.left -= len(data)
        return data

    def close(self):
        self.file.close()


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        if self.path.startswith(REVALIDATED):
            self.send_header('Cache-Control', 'no-cache')
        else:
            self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

    def send_head(self):
        """Films are sent in the pieces they are asked for: without that, Safari does not play them at all."""
        asked = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
        path = self.translate_path(self.path)
        if not (asked and path.endswith('.mp4') and os.path.isfile(path)):
            return super().send_head()
        size = os.path.getsize(path)
        start = int(asked[1])
        end = min(int(asked[2] or size - 1), size - 1)
        if start > end:
            self.send_response(416)
            self.send_header('Content-Range', f'bytes */{size}')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return None
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(end - start + 1))
        self.send_header('Last-Modified', self.date_time_string(os.path.getmtime(path)))
        self.end_headers()
        return Piece(path, start, end - start + 1)

    def copyfile(self, source, outputfile):
        """
        Send the file in pieces, waiting out a full network buffer.

        A chapter asks for a dozen models of 10-25 MB at once. On macOS the loopback
        interface can then run out of buffer space and a send fails with ENOBUFS
        ("No buffer space available"). The stock handler lets that abort the response
        half-way, which the game sees as "Failed to fetch". The shortage clears within
        milliseconds, so pause and carry on from where the send stopped.
        """
        sock = self.connection
        try:
            while True:
                data = source.read(CHUNK)
                if not data:
                    return
                view = memoryview(data)
                waited = 0.0
                while view:
                    try:
                        view = view[sock.send(view):]
                        waited = 0.0
                    except OSError as err:
                        if err.errno not in (errno.ENOBUFS, errno.EAGAIN, errno.EINTR) or waited > 20:
                            raise
                        pause = 0.005 if waited < 0.1 else 0.05
                        time.sleep(pause)
                        waited += pause
        except CLIENT_GONE:
            # The browser went away (reload, closed tab): nothing to report.
            self.close_connection = True

    def handle(self):
        try:
            super().handle()
        except CLIENT_GONE:
            pass


def game_already_running(port):
    """True if the program holding this port is serving this folder's copy of the game."""
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request('GET', '/index.html')
        served = conn.getresponse().read()
        with open(os.path.join(ROOT_DIR, 'index.html'), 'rb') as page:
            return served == page.read()
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


if __name__ == '__main__':
    port = int(os.environ.get('PORT', '8080'))
    try:
        httpd = http.server.ThreadingHTTPServer(('127.0.0.1', port), NoCacheHandler)
    except OSError as err:
        if err.errno != errno.EADDRINUSE:
            raise
        if game_already_running(port):
            print(f'Battle Axe 3D is already running: open http://127.0.0.1:{port}\n'
                  'It always serves the latest files, so just reload the page to see changes.')
            sys.exit(0)
        sys.exit(f'Port {port} is in use by another program, so the game could not start.\n'
                 f'Use a different port, for example: PORT={port + 1} python3 server.py')
    print(f'Battle Axe 3D server ready on http://127.0.0.1:{port} (local pre-generated voice .wav mode)', flush=True)
    httpd.serve_forever()
