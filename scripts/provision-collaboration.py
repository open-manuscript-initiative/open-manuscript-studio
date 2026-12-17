#!/usr/bin/env python3
"""Install the Studio WebSocket route and retire the former standalone service on Plesk."""
import argparse
import base64
import hashlib
import http.client
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

DOMAIN = 'studio.openmanuscript.org'
VHOST = Path('/var/www/vhosts/system') / DOMAIN / 'conf/vhost_nginx.conf'
UNIT = 'omi-studio-collaboration-demo.service'
UNIT_FILE = Path('/etc/systemd/system') / UNIT
OLD_ENV = Path('/etc/omi-studio-collaboration-demo.env')
OLD_DATA = Path('/var/lib/omi-collaboration-demo')
SUDOERS = Path('/etc/sudoers.d')
STUDIO = Path('/var/www/vhosts/openmanuscript.org/studio')
BACKUPS = Path('/var/backups')
LIVE = '/collaboration/ws'
LEGACY = {'/collaboration-demo/api/': 3020, '/collaboration-demo/ws': 3021}
PROXY = """location ^~ /collaboration/ws {
    proxy_pass http://127.0.0.1:3022;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 10s;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
"""
MARKER = re.compile(r'# (BEGIN|END) OMI Studio collaboration demo managed block')
LOCATION = re.compile(r'location\s+(?:(?:\^~|=)\s+)?(/collaboration(?:-demo)?/\S*?)\s*\{')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def migrate(text):
    """Preserve existing production and unrelated directives, including manual Plesk additions."""
    lines = iter(text.splitlines(keepends=True))
    result = []
    inside = found = False
    for line in lines:
        marker = MARKER.fullmatch(line.strip())
        if marker:
            require(inside == (marker[1] == 'END'), 'Malformed legacy block markers')
            inside = not inside
            continue
        directive = line.partition('#')[0].strip()
        match = LOCATION.fullmatch(directive)
        if not match or match[1] not in (*LEGACY, LIVE):
            require('/collaboration-demo/' not in directive and LIVE not in directive,
                    'Review nonstandard collaboration rules in Plesk before migration')
            result.append(line)
            continue
        route = match[1]
        block = [line]
        for part in lines:
            block.append(part)
            code = part.partition('#')[0].strip()
            if code == '}':
                break
            require(not MARKER.fullmatch(part.strip()) and not re.search(r'[{}]', code),
                    'Review nested collaboration rules in Plesk')
        else:
            raise ValueError('Unterminated collaboration location')
        body = '\n'.join(part.partition('#')[0] for part in block[1:-1])
        targets = re.findall(r'\bproxy_pass\s+([^;\s]+)\s*;', body)
        if route == LIVE:
            require(not found and targets == ['http://127.0.0.1:3022'],
                    'Duplicate or nonstandard production WebSocket proxy')
            found = True
            result.extend(block)
        else:
            require(len(targets) == 1 and re.fullmatch(
                rf'http://127\.0\.0\.1:{LEGACY[route]}(?:/[^;\s]*)?', targets[0]),
                'Unexpected upstream for a retired location')
    require(not inside, 'Incomplete legacy block')
    updated = ''.join(result)
    if not found:
        updated += ('' if not updated or updated.endswith('\n') else '\n') + PROXY
    return updated


def run(*args):
    subprocess.run(args, check=True, timeout=90)


def handshake(public):
    """Check a real upgrade without sending credentials or joining a room."""
    conn = (http.client.HTTPSConnection(DOMAIN, timeout=5) if public else
            http.client.HTTPConnection('127.0.0.1', 3022, timeout=5))
    key = base64.b64encode(os.urandom(16)).decode()
    digest = hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()
    try:
        conn.request('GET', LIVE, headers={
            'Upgrade': 'websocket', 'Connection': 'Upgrade', 'Origin': 'https://' + DOMAIN,
            'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
        })
        response = conn.getresponse()
        require(response.status == 101 and response.getheader('Upgrade', '').lower() == 'websocket'
                and 'upgrade' in response.getheader('Connection', '').lower().replace(',', ' ').split()
                and response.getheader('Sec-WebSocket-Accept') == base64.b64encode(digest).decode(),
                f'WebSocket verification failed on {conn.host} (HTTP {response.status})')
    finally:
        conn.close()


def write_config(path, content):
    require(not path.is_symlink(), f'Refusing symlink {path}')
    if content is None:
        path.unlink(missing_ok=True)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        staged = Path(tmp.name)
        try:
            tmp.write(content)
            tmp.flush()
            if path.exists():
                old = path.stat()
                os.fchown(tmp.fileno(), old.st_uid, old.st_gid)
                os.fchmod(tmp.fileno(), stat.S_IMODE(old.st_mode))
            else:
                os.fchmod(tmp.fileno(), 0o644)
            os.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)


def reload_proxy():
    run('plesk', 'sbin', 'httpdmng', '--reconfigure-domain', DOMAIN, '-no-restart')
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')


def install_proxy(original, updated):
    handshake(False)
    require((VHOST.read_bytes() if VHOST.exists() else None) == original,
            'Plesk configuration changed during the check')
    if original == updated:
        run('nginx', '-t')
        handshake(True)
        return
    write_config(VHOST, updated)
    try:
        reload_proxy()
        require(VHOST.read_bytes() == updated, 'Plesk regenerated the old rules')
        for attempt in range(5):
            try:
                handshake(True)
                break
            except (OSError, ValueError, http.client.HTTPException):
                if attempt == 4:
                    raise
                time.sleep(1)
    except BaseException:
        write_config(VHOST, original)
        reload_proxy()
        raise


def retired_permissions():
    """Only remove the exact dedicated restart grant, never a shared command list."""
    changes = {}
    grant = re.compile(r'[\w.-]+\s+ALL\s*=\s*\(root\)\s+NOPASSWD:\s*'
                       r'/usr/bin/systemctl\s+restart\s+' + re.escape(UNIT))
    for path in [SUDOERS.parent / 'sudoers', *sorted(SUDOERS.glob('*'))]:
        if not path.is_file():
            continue
        before = path.read_bytes()
        kept = []
        for line in before.splitlines(keepends=True):
            if UNIT.encode() in line and not line.lstrip().startswith(b'#'):
                require(path.parent == SUDOERS and not path.is_symlink()
                        and not (kept and kept[-1].rstrip().endswith(b'\\'))
                        and grant.fullmatch(line.decode().strip()),
                        f'Review custom restart privileges in {path} with visudo')
            else:
                kept.append(line)
        if b''.join(kept) != before:
            changes[path] = (before, b''.join(kept))
    return changes


def revoke(changes):
    if not changes:
        return
    run('visudo', '-c')
    for path, (original, _) in changes.items():
        require(path.read_bytes() == original, f'{path} changed during the migration')
    try:
        for path, (_, updated) in changes.items():
            write_config(path, updated)
        run('visudo', '-c')
    except BaseException:
        for path, (original, _) in changes.items():
            write_config(path, original)
        raise


def main(apply):
    require(os.geteuid() == 0, 'Run as root from a reviewed copy')
    require(VHOST.parent.is_dir() and not VHOST.is_symlink(), 'Check the Plesk vhost path')
    original = VHOST.read_bytes() if VHOST.exists() else None
    updated = migrate((original or b'').decode()).encode()
    changes = retired_permissions()
    old_paths = [UNIT_FILE, OLD_ENV, OLD_DATA, STUDIO / 'httpdocs/collaboration-demo',
                 STUDIO / 'repository/demos/collaboration']
    remaining = [path for path in old_paths if path.exists() or path.is_symlink()]
    for path in remaining:
        require(path.resolve() == path, f'Review symlink at {path}')
    if UNIT_FILE in remaining:
        unit = UNIT_FILE.read_text()
        require(f'EnvironmentFile={OLD_ENV}' in unit and 'server.mjs' in unit,
                'Review the customized service before retiring it')
    deployed = not (old_paths[-1] / 'server.mjs').exists()
    if not deployed:
        print('The old application is still checked out. Deploy the retirement commit first.')
    print('Proxy change:', updated != original, 'Sudoers changes:', len(changes))
    for path in remaining:
        print('Retire:', path)
    if not apply:
        print('Dry run. Use --apply to migrate and verify the production route before retiring the service.')
        return
    require(deployed, 'Retirement commit required')
    backup = None
    if remaining or changes or updated != original:
        BACKUPS.mkdir(mode=0o755, exist_ok=True)
        require(all(p.lstat().st_dev == BACKUPS.stat().st_dev and not p.is_mount()
                    for p in remaining), 'Move retired files on separate mounts manually')
        backup = Path(tempfile.mkdtemp(prefix='omi-retired-', dir=BACKUPS))
        print('Restricted recovery directory:', backup, flush=True)
        if original is not None:
            (backup / 'vhost_nginx.conf').write_bytes(original)
        for path, (before, _) in changes.items():
            (backup / ('sudoers-' + path.name)).write_bytes(before)
    install_proxy(original, updated)
    revoke(changes)
    if UNIT_FILE in remaining:
        run('systemctl', 'disable', '--now', UNIT)
    if remaining:
        for path in remaining:
            path.rename(backup / path.name)
    if UNIT_FILE in remaining:
        run('systemctl', 'daemon-reload')
    handshake(False)
    handshake(True)
    print('Studio WebSocket verified locally and over HTTPS.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='apply the verified migration')
    try:
        main(parser.parse_args().apply)
    except (OSError, ValueError, http.client.HTTPException, subprocess.SubprocessError) as error:
        raise SystemExit(str(error))
