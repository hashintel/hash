#!/usr/bin/env python3
"""Restore and run the synthetic SAP demo with Docker Compose and Python 3.10+."""

import argparse
import gzip
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import urllib.request


root = Path(__file__).resolve().parent
manifest = json.loads((root / 'manifest.json').read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('command', choices=['up', 'verify', 'stop', 'reset'])
parser.add_argument('--project', default='hash-sap-demo')
parser.add_argument('--confirm-reset', action='store_true')
args = parser.parse_args()
if not args.project.startswith('hash-sap-demo') or not all(c.islower() or c.isdigit() or c == '-' for c in args.project):
    parser.error('The project name must start with hash-sap-demo and contain lowercase letters, digits or hyphens.')

runtime = root / '.runtime' / args.project

# Only Docker connection settings are inherited. Application credentials use the demo defaults.
env = {key: os.environ[key] for key in ('PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH') if key in os.environ}
runtime.mkdir(parents=True, exist_ok=True)
env['HASH_DEMO_ATLAS_DIR'] = str(runtime / 'atlas')
(runtime / 'empty.env').write_text('')
compose = ['docker', 'compose', '--project-name', args.project, '--env-file', str(runtime / 'empty.env'), '-f', str(root / 'compose.json')]
# This override is used by the isolated restore check. Normal setup needs no override.
if os.environ.get('HASH_DEMO_TEST_OVERRIDE'):
    compose += ['-f', str(Path(os.environ['HASH_DEMO_TEST_OVERRIDE']).resolve())]


def run(command, *, input=None, capture=False):
    return subprocess.run(command, input=input, stdout=subprocess.PIPE if capture else None, check=True, env=env, cwd=root).stdout


def dc(*command, **kwargs):
    return run([*compose, *command], **kwargs)


def sql(database, statement):
    return dc('exec', '-T', 'postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database, input=statement.encode(), capture=True).decode().strip()


def check_files():
    for name, entry in manifest['files'].items():
        path = root / 'data' / name
        if hashlib.sha256(path.read_bytes()).hexdigest() != entry['sha256']:
            raise RuntimeError(f'Checksum mismatch: {path}. Restore the file from Git before starting.')
    print('Snapshot checksums passed.', flush=True)


def check_graph_api():
    api_port = dc('port', 'api', '5001', capture=True).decode().strip().rsplit(':', 1)[1]
    frontend_port = dc('port', 'api', '3000', capture=True).decode().strip().rsplit(':', 1)[1]
    base = f'http://localhost:{api_port}'
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def request(path, data=None, headers=None, method=None):
        request_headers = {'Accept': 'application/json', 'Origin': f'http://localhost:{frontend_port}'}
        request_headers.update(headers or {})
        if data is not None:
            request_headers['Content-Type'] = 'application/json'
        body = json.dumps(data).encode() if data is not None else None
        with client.open(urllib.request.Request(base + path, data=body, headers=request_headers, method=method), timeout=30) as response:
            return response.headers, response.read()

    _, body = request('/auth/self-service/login/browser')
    flow = json.loads(body)
    csrf = next(node['attributes']['value'] for node in flow['ui']['nodes'] if node['attributes'].get('name') == 'csrf_token')
    request('/auth/self-service/login?flow=' + flow['id'], {'method': 'password', 'identifier': 'alice@example.com', 'password': 'password', 'csrf_token': csrf})
    _, body = request('/atlas/current')
    generation = json.loads(body)['generation']
    if generation != manifest['generation']:
        raise RuntimeError(f'Atlas serves generation {generation}, expected {manifest["generation"]}.')
    headers, _ = request(f'/atlas/generation/{generation}/manifest', method='POST')
    _, tile = request(f'/atlas/tile/{generation}/plain/0/0/0', {'detail': 'auxiliary'}, {'Atlas-Authority': headers['Atlas-Authority'], 'Accept': 'application/vnd.hash.saltile'})
    if not tile.startswith(b'SALTILET'):
        raise RuntimeError('Atlas returned an invalid root tile.')
    print(f'Fresh demo login, Atlas manifest and graph tile passed ({len(tile)} bytes).', flush=True)


def verify():
    check_files()
    counts = json.loads(sql('graph', """SELECT json_build_object(
      'entities', (SELECT count(*) FROM entity_ids),
      'editions', (SELECT count(*) FROM entity_editions),
      'embeddings', (SELECT count(*) FROM entity_embeddings WHERE property IS NULL),
      'sap_editions', (SELECT count(*) FROM entity_editions WHERE provenance @> '{"sources":[{"location":{"name":"SAP Mock Data (synthetic)"}}]}'))"""))
    for name, expected in manifest['counts'].items():
        if counts[name] < expected:
            raise RuntimeError(f'{name}: expected at least {expected}, found {counts[name]}')
    if sql('kratos', "SELECT count(*) FROM identities WHERE traits->'emails' = '[\"alice@example.com\"]'") != '1':
        raise RuntimeError('The synthetic demo login is missing.')
    dc('exec', '-T', 'atlas', '/hash-graph', 'atlas', 'healthcheck')
    if (runtime / 'atlas' / 'current').read_text().strip() != manifest['generation']:
        raise RuntimeError('The Atlas generation differs from the packaged snapshot.')
    check_graph_api()
    print(json.dumps({'database': counts, 'atlas_generation': manifest['generation']}, indent=2), flush=True)


def up():
    check_files()
    atlas = runtime / 'atlas'
    if not atlas.exists():
        staging = runtime / 'atlas-extract'
        if staging.exists():
            shutil.rmtree(staging)
        staging.mkdir()
        with tarfile.open(root / 'data' / 'atlas.tar.gz') as archive:
            for member in archive.getmembers():
                path = Path(member.name)
                if path.is_absolute() or '..' in path.parts or not (member.isfile() or member.isdir()):
                    raise RuntimeError(f'Invalid Atlas archive member: {member.name}')
            archive.extractall(staging)
        staging.rename(atlas)
    dc('up', '-d', '--build', '--wait', '--wait-timeout', '180', 'postgres')
    marker = sql('postgres', "SELECT to_regclass('public.seeded_demo_restore') IS NOT NULL")
    fingerprint = hashlib.sha256((root / 'manifest.json').read_bytes()).hexdigest()
    if marker == 't':
        if sql('postgres', 'SELECT fingerprint FROM seeded_demo_restore') != fingerprint:
            raise RuntimeError('This project contains another snapshot. Choose a new --project name.')
        print('Existing demo data retained.', flush=True)
    else:
        for db in ('graph', 'kratos'):
            if sql(db, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") != '0':
                raise RuntimeError('Restore refused: the project database is not empty. Choose a new --project name or explicitly reset this demo.')
        for db in ('graph', 'kratos'):
            for section in ('pre-data', 'data', 'post-data'):
                print(f'Restoring {db} {section}...', flush=True)
                with gzip.open(root / 'data' / f'{db}-{section}.sql.gz', 'rb') as stream:
                    dc('exec', '-T', 'postgres', 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, input=stream.read())
            sql(db, f'GRANT USAGE ON SCHEMA public TO {db}; GRANT ALL ON ALL TABLES IN SCHEMA public TO {db}; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO {db}; ANALYZE;')
        sql('postgres', f"CREATE TABLE seeded_demo_restore (fingerprint text PRIMARY KEY); INSERT INTO seeded_demo_restore VALUES ('{fingerprint}');")
    dc('up', '-d', '--build', '--wait', '--wait-timeout', '240')
    verify()
    print('\nOpen http://localhost:3000/entities and select Graph view.\nLogin: alice@example.com / password', flush=True)


try:
    if args.command == 'up':
        up()
    elif args.command == 'verify':
        verify()
    elif args.command == 'stop':
        dc('down')
        print('Stopped. Database volumes and Atlas files are retained.')
    else:
        if not args.confirm_reset:
            parser.error('Reset deletes this demo project’s local data. Pass --confirm-reset to proceed.')
        dc('down', '--volumes')
        if (runtime / 'atlas').exists():
            shutil.rmtree(runtime / 'atlas')
        print('Removed this demo project’s Docker volumes. Run up to restore the snapshot.')
except (subprocess.CalledProcessError, RuntimeError, OSError) as error:
    sys.exit(str(error))
