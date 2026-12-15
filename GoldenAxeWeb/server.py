"""
Battle Axe 3D local web server.
Multi-threaded static HTTP server. Code is never cached, so edits show up on reload; large
assets are revalidated, so an unchanged model is not downloaded again
(all hero voices are pre-generated realistic .wav files played locally—zero realtime LLM/API calls).
"""
import errno
import http.server
import os
import time

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# Assets under these folders are big and change rarely: the browser may keep its copy but
# must ask each time whether the file has changed (answered with a cheap 304 when it has not).
REVALIDATED = ('/assets/', '/vendor/')

CHUNK = 256 * 1024
CLIENT_GONE = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        if self.path.startswith(REVALIDATED):
            self.send_header('Cache-Control', 'no-cache')
        else:
            self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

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


if __name__ == '__main__':
    port = int(os.environ.get('PORT', '8080'))
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', port), NoCacheHandler)
    print(f'Battle Axe 3D server ready on http://127.0.0.1:{port} (local pre-generated voice .wav mode)', flush=True)
    httpd.serve_forever()
