"""Private stdio adapter for one interactive Bash in the Linux tool image."""
import base64
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import signal
import struct
import sys
import termios
import time


def resize(fd, frame):
    cols, rows = frame["cols"], frame["rows"]
    if not (2 <= cols <= 500 and 1 <= rows <= 250):
        raise ValueError("Invalid terminal size")
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def relay(fd):
    # Both directions can stall independently, e.g. a large paste while
    # a foreground process is printing. Bound the queues and allow short writes.
    for stream in (0, 1, fd):
        os.set_blocking(stream, False)
    incoming, keys, output = b"", b"", b"OMI-PTY/1\n"
    ended = False
    deadline = time.monotonic() + 4 * 60 * 60
    while time.monotonic() < deadline:
        reading, writing = [], []
        if not ended:
            if len(keys) < 65536:
                reading.append(0)
            if len(output) < 65536:
                reading.append(fd)
            if keys:
                writing.append(fd)
        if output:
            writing.append(1)
        elif ended:
            return
        ready, writable, _ = select.select(reading, writing, [], 5)
        if 1 in writable:
            output = output[os.write(1, output):]
        if 0 in ready:
            data = os.read(0, 16384)
            if not data:
                return
            incoming += data
            while b"\n" in incoming:
                line, incoming = incoming.split(b"\n", 1)
                frame = json.loads(line)
                if "cols" in frame:
                    resize(fd, frame)
                keys += base64.b64decode(frame["data"], validate=True)
            if len(incoming) > 32768:
                raise ValueError("Oversized input")
        try:
            if fd in ready:
                chunk = os.read(fd, 16384)
                output += chunk
                ended = not chunk
            if fd in writable and not ended:
                keys = keys[os.write(fd, keys):]
        except BlockingIOError:
            continue
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            ended = True  # Linux returns EIO when the slave closes.


def main():
    # The broker validates all project limits before launch and waits for
    # our marker before sending input. No editor-selected executable or path.
    job = json.loads(sys.stdin.buffer.readline(6 * 1024 * 1024 + 1))
    root = Path.cwd()
    for item in job["files"]:
        path = root / item["name"]
        if not path.resolve().is_relative_to(root) or any(
                part.startswith(".") for part in Path(item["name"]).parts):
            raise ValueError("Invalid source")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("x", encoding="utf-8") as file:
            file.write(item["source"])

    pid, fd = pty.fork()
    if pid == 0:
        resize(0, job)
        os.environ.update(TERM="xterm-256color", LANG="C.UTF-8", HISTFILE="/dev/null",
                          PS1=r"omi:\w\$ ")
        os.execv("/bin/bash", ["bash", "--noprofile", "--norc", "-i"])
    try:
        relay(fd)
    finally:
        os.close(fd)
        try:
            os.killpg(pid, signal.SIGHUP)
        except ProcessLookupError:
            pass


if __name__ == "__main__":
    main()
