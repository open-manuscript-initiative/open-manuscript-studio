"""One reviewed transfer in the live terminal container. Never follow links."""
import base64
import hashlib
import json
import os
import re
import secrets
import stat
import sys
import unicodedata
from contextlib import contextmanager

LIMIT = 262144
DIRECTORY = os.O_DIRECTORY | os.O_NOFOLLOW


def valid(name):
    parts = name.split("/")
    return (len(name) <= 255 and len(parts) <= 9 and not name.lower().endswith(".omi.tex")
            and all(part and not part.startswith(".") and not part.endswith(".")
                    and part.strip() == part and not re.search(r'[\\:*?"<>|]', part)
                    and all(unicodedata.category(c) not in ("Cc", "Cf", "Cs") for c in part)
                    for part in parts))


def checked(data):
    text = data.decode("utf8")
    if len(data) > LIMIT or "\0" in text or re.search(r"^\ufeff?% OMI(?:-ARCHIVE/|-PACKAGE\s*$)", text, re.M):
        raise ValueError()
    return data


@contextmanager
def directory(parent, path, create=False):
    fd = os.dup(parent)
    try:
        for part in path:
            if create:
                try:
                    os.mkdir(part, dir_fd=fd)
                except FileExistsError:
                    pass
            child = os.open(part, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def read(fd, leaf, limit=LIMIT):
    try:
        handle = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    except FileNotFoundError:
        return None, None, 0o644
    with os.fdopen(handle, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > limit:
            raise ValueError()
        data = checked(stream.read(limit + 1))
        if len(data) > limit:
            raise ValueError()
        return hashlib.sha256(data).hexdigest(), data, info.st_mode & 0o777


def listing(root):
    names, visited = [], 0

    def walk(fd, prefix):
        nonlocal visited
        with os.scandir(fd) as entries:
            for entry in entries:
                visited += 1
                if visited > 2048 or len(names) >= 256:
                    return
                name = prefix + entry.name
                if not valid(name):
                    continue
                try:
                    if entry.is_dir(follow_symlinks=False):
                        with directory(fd, [entry.name]) as child:
                            walk(child, name + "/")
                    elif entry.is_file(follow_symlinks=False):
                        info = entry.stat(follow_symlinks=False)
                        if info.st_nlink == 1 and info.st_size <= LIMIT:
                            names.append(name)
                except OSError:
                    continue

    walk(root, "")
    return dict(status="ok", names=sorted(names), truncated=visited > 2048 or len(names) >= 256)


def versions(root, names):
    # Only hash previously shared paths. Return no file content. Match the
    # editor's LF normalization without changing raw write preconditions.
    if not isinstance(names, list) or not 1 <= len(names) <= 256:
        raise ValueError()
    if any(not isinstance(name, str) or not valid(name) for name in names):
        raise ValueError()
    if len({unicodedata.normalize("NFC", name) for name in names}) != len(names):
        raise ValueError()
    remaining = 4194304
    result = []
    for name in names:
        *parts, leaf = name.split("/")
        try:
            with directory(root, parts) as fd:
                _, data, _ = read(fd, leaf, min(remaining, LIMIT))
            if data is None:
                result.append(None)
            else:
                remaining -= len(data)
                text = checked(data.replace(b"\r\n", b"\n").replace(b"\r", b"\n"))
                result.append(hashlib.sha256(text).hexdigest())
        except FileNotFoundError:
            result.append(None)
        except (ValueError, OSError):
            result.append("blocked")
    return dict(listing(root), versions=result)


def transfer(root, job):
    if job["op"] == "versions":
        return versions(root, job["names"])
    if job["op"] == "list":
        return listing(root)
    name = job["name"]
    if not valid(name):
        raise ValueError()
    *parts, leaf = name.split("/")
    create = job["op"] == "write" and job["expected"] is None
    with directory(root, parts, create) as fd:
        digest, data, mode = read(fd, leaf)
        if job["op"] == "read":
            return dict(status="ok", digest=digest, data=base64.b64encode(data or b"").decode())
        if job["op"] != "write" or digest != job["expected"]:
            return dict(status="conflict")
        data = checked(job["source"].encode())
        temp = ".sync-" + secrets.token_hex(16)
        handle = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd)
        try:
            with os.fdopen(handle, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fchmod(handle, mode)
                os.fsync(handle)
            if create:
                os.link(temp, leaf, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
            else:
                if read(fd, leaf)[0] != digest:
                    return dict(status="conflict")
                os.replace(temp, leaf, src_dir_fd=fd, dst_dir_fd=fd)
        finally:
            try:
                os.unlink(temp, dir_fd=fd)
            except FileNotFoundError:
                pass
        return dict(status="ok", digest=hashlib.sha256(data).hexdigest())


if __name__ == "__main__":
    try:
        job = json.load(sys.stdin)
        root = os.open(".", DIRECTORY)
        try:
            result = transfer(root, job)
        finally:
            os.close(root)
    except FileNotFoundError:
        result = dict(status="ok", digest=None, data="") if job["op"] == "read" else dict(status="conflict")
    except (ValueError, KeyError, OSError, TypeError):
        result = dict(status="blocked")
    print(json.dumps(result, ensure_ascii=False))
