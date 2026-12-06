#!/usr/bin/env python3
"""Image-only deployment using the running container's Compose configuration."""
import copy
import fcntl
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import time


def run(args, *, env=None, stdin=None):
    result = subprocess.run(args, input=stdin, text=True, capture_output=True, env=env)
    if result.returncode:
        # Compose errors can contain expanded environment variables.
        raise RuntimeError(f'{args[0]} {args[1] if len(args) > 1 else ""} failed (exit {result.returncode})')
    return result.stdout.strip()


def release_config(config, service, image, perpay=False):
    candidate = copy.deepcopy(config)
    services = candidate['services']
    if service not in services:
        raise ValueError('Requested service is absent from the existing Compose configuration')
    managed = [service]
    if perpay:
        if service != 'app' or 'backup' not in services:
            raise ValueError('PerPay requires the existing app and backup services')
        managed += [name for name in ('backup', 'maintenance', 'updater') if name in services]
    for name in managed:
        services[name]['image'] = image
        services[name].pop('build', None)
        services[name]['pull_policy'] = 'never'
    return candidate, managed


def version(tag):
    match = re.fullmatch(r'v(\d+)\.(\d+)\.(\d+)', tag)
    if not match:
        raise ValueError('Only stable vMAJOR.MINOR.PATCH tags can deploy')
    return tuple(map(int, match.groups()))


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n')
    path.chmod(0o600)


def server(request):
    project, service = request['project'], request['service']
    if not all(re.fullmatch(r'[a-zA-Z0-9_-]+', item) for item in (project, service)):
        raise ValueError('Invalid Compose project or service')
    image, revision = request['image'], request['revision']
    if not re.fullmatch(r'ghcr\.io/[a-z0-9_./-]+(?::[a-zA-Z0-9_.-]+)?@sha256:[a-f0-9]{64}', image):
        raise ValueError('Deployment requires a pinned GHCR image digest')
    if not re.fullmatch(r'[a-f0-9]{40}', revision):
        raise ValueError('Invalid Git revision')
    target_version = version(request['tag'])
    if request['health_path'] not in ('/health', '/api/health', '/healthz'):
        raise ValueError('Invalid health endpoint')
    perpay = project == 'perpay'
    lock_path = Path('/tmp') / f'compose-image-deploy-{project}.lock'
    descriptor = os.open(lock_path, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as lock, tempfile.TemporaryDirectory(prefix='registry-auth-') as auth:
        fcntl.flock(lock, fcntl.LOCK_EX)
        env = dict(os.environ, DOCKER_CONFIG=auth)
        ids = run(['docker', 'ps', '-a', '-q', '--filter', f'label=com.docker.compose.project={project}',
                   '--filter', f'label=com.docker.compose.service={service}']).splitlines()
        if len(ids) != 1:
            raise RuntimeError('Expected exactly one existing application container; refusing first installation')
        container = json.loads(run(['docker', 'inspect', ids[0]]))[0]
        live_tag = container['Config'].get('Image', '').split('@', 1)[0].rsplit(':', 1)[-1]
        if re.fullmatch(r'v?\d+\.\d+\.\d+', live_tag):
            if target_version < version(live_tag if live_tag.startswith('v') else 'v' + live_tag):
                raise RuntimeError('Release tag is older than the currently deployed application')
        labels = container['Config']['Labels']
        directory = Path(labels['com.docker.compose.project.working_dir'])
        files = labels['com.docker.compose.project.config_files'].split(',')
        if not directory.is_absolute() or not all(Path(file).is_file() for file in files):
            raise RuntimeError('Existing Compose files are unavailable')
        state = directory / '.auto-deploy'
        state.mkdir(mode=0o700, exist_ok=True)
        state.chmod(0o700)
        receipt = state / 'last-success.json'
        if receipt.exists() and target_version < version(json.loads(receipt.read_text())['tag']):
            raise RuntimeError('An older tag cannot replace a newer deployed version')
        original = ['docker', 'compose', '--project-directory', str(directory), '-p', project]
        for file in files:
            original += ['-f', file]
        current = json.loads(run(original + ['config', '--format', 'json']))
        candidate, managed = release_config(current, service, image, perpay)
        running_services = run(['docker', 'ps', '--format', '{{.Label "com.docker.compose.service"}}',
                                '--filter', f'label=com.docker.compose.project={project}']).splitlines()
        active = [service] + [name for name in managed if name != service and name in running_services]
        if perpay and 'backup' not in active:
            raise RuntimeError('PerPay backup container must already be running')
        # Store both resolved configs on the server only; they may contain secrets.
        stamp = f'{time.time_ns()}-{revision[:12]}'
        previous_path = state / f'{stamp}-previous.json'
        next_path = state / f'{stamp}.json'
        write_json(previous_path, current)
        write_json(next_path, candidate)
        compose = ['docker', 'compose', '--project-directory', str(directory), '-p', project, '-f', str(next_path)]
        rollback = ['docker', 'compose', '--project-directory', str(directory), '-p', project, '-f', str(previous_path)]
        run(compose + ['config', '--quiet'])
        # Pin the rollback image to what the old container actually runs, not a mutable tag.
        for name in active:
            old_ids = run(['docker', 'ps', '-a', '-q', '--filter', f'label=com.docker.compose.project={project}',
                           '--filter', f'label=com.docker.compose.service={name}']).splitlines()
            if len(old_ids) != 1:
                raise RuntimeError('Managed container count changed')
            current['services'][name]['image'] = json.loads(run(['docker', 'inspect', old_ids[0]]))[0]['Image']
            current['services'][name].pop('build', None)
            current['services'][name]['pull_policy'] = 'never'
        write_json(previous_path, current)
        run(['docker', 'login', 'ghcr.io', '-u', request['registry_user'], '--password-stdin'],
            env=env, stdin=request['registry_token'] + '\n')
        run(['docker', 'pull', image], env=env)
        built = json.loads(run(['docker', 'image', 'inspect', image]))[0]
        if built['Config'].get('Labels', {}).get('org.opencontainers.image.revision') != revision:
            raise RuntimeError('Image revision does not match the release commit')
        if perpay:
            backup = json.loads(run(original + ['exec', '-T', 'backup', 'node', 'dist/backup/runner.js', 'run-once']))
            if not backup.get('backup', {}).get('sha256'):
                raise RuntimeError('PerPay pre-deployment backup did not return a checksum')
            write_json(state / f'{stamp}-backup.json', backup)
            run(original + ['stop', 'backup'])
            run(original + ['stop', 'app'])
        try:
            run(compose + ['up', '-d', '--no-build', '--pull', 'never', '--no-deps',
                           '--wait', '--wait-timeout', '600'] + active)
            app_id = run(compose + ['ps', '-q', service])
            probe = ('fetch("http://127.0.0.1:8080' + request['health_path'] + '")'
                     '.then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))')
            if perpay:
                probe = probe.replace(':8080', ':6190')
            healthy = False
            for _ in range(30):
                try:
                    run(['docker', 'exec', app_id, 'node', '-e', probe])
                    healthy = True
                    break
                except RuntimeError:
                    time.sleep(2)
            if not healthy:
                raise RuntimeError('Application HTTP health check failed')
        except BaseException:
            if not perpay:
                run(rollback + ['up', '-d', '--no-build', '--pull', 'never', '--no-deps',
                                '--wait', '--wait-timeout', '120'] + active)
                print('Previous application image restored', flush=True)
            else:
                # Database migrations cannot be reversed safely by swapping images.
                print('PerPay deployment failed; server-side backup retained, no automatic database downgrade', flush=True)
            raise
        write_json(receipt, {'tag': request['tag'], 'revision': revision, 'image': image,
                             'compose_file': str(next_path), 'deployed_at': time.time()})
        print(f'Deployed {project} {request["tag"]} ({revision[:12]}); existing Compose settings retained')


def client():
    required = ['DEPLOY_HOST', 'DEPLOY_USER', 'DEPLOY_SSH_KEY', 'DEPLOY_KNOWN_HOSTS',
                'DEPLOY_IMAGE', 'DEPLOY_REVISION', 'DEPLOY_TAG', 'DEPLOY_PROJECT', 'DEPLOY_SERVICE',
                'REGISTRY_USER', 'REGISTRY_TOKEN', 'DEPLOY_HEALTH_PATH']
    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        raise ValueError('Missing deployment configuration: ' + ', '.join(missing))
    host, user = os.environ['DEPLOY_HOST'], os.environ['DEPLOY_USER']
    if not re.fullmatch(r'[a-zA-Z0-9.-]+', host) or not re.fullmatch(r'[a-zA-Z0-9_-]+', user):
        raise ValueError('Invalid SSH host/user')
    port = int(os.environ.get('DEPLOY_PORT') or '22')
    if not 1 <= port <= 65535:
        raise ValueError('Invalid SSH port')
    request = {key: os.environ[source] for key, source in {
        'project': 'DEPLOY_PROJECT', 'service': 'DEPLOY_SERVICE', 'image': 'DEPLOY_IMAGE',
        'revision': 'DEPLOY_REVISION', 'tag': 'DEPLOY_TAG', 'health_path': 'DEPLOY_HEALTH_PATH',
        'registry_user': 'REGISTRY_USER', 'registry_token': 'REGISTRY_TOKEN'}.items()}
    version(request['tag'])
    with tempfile.TemporaryDirectory(prefix='deploy-ssh-') as temporary:
        key = Path(temporary) / 'key'
        hosts = Path(temporary) / 'known_hosts'
        key.write_text(os.environ['DEPLOY_SSH_KEY'].rstrip() + '\n')
        hosts.write_text(os.environ['DEPLOY_KNOWN_HOSTS'].rstrip() + '\n')
        key.chmod(0o600)
        hosts.chmod(0o600)
        common = ['-i', str(key), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes',
                  '-o', 'StrictHostKeyChecking=yes', '-o', f'UserKnownHostsFile={hosts}',
                  '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4']
        ssh = ['ssh', '-p', str(port)] + common + [f'{user}@{host}']
        remote = run(ssh + ['mktemp -d /tmp/compose-deploy.XXXXXXXX'])
        if not re.fullmatch(r'/tmp/compose-deploy\.[a-zA-Z0-9]+', remote):
            raise RuntimeError('Invalid server temporary directory')
        try:
            run(['scp', '-P', str(port)] + common + [str(Path(__file__).resolve()), f'{user}@{host}:{remote}/deploy.py'])
            command = 'python3 ' + shlex.quote(remote + '/deploy.py') + ' --server'
            result = subprocess.run(ssh + [command], input=json.dumps(request), text=True)
            if result.returncode:
                raise RuntimeError(f'Remote deployment failed (exit {result.returncode})')
        finally:
            run(ssh + ['python3 -c ' + shlex.quote('import shutil; shutil.rmtree(' + repr(remote) + ')')])


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['--server']:
            server(json.load(sys.stdin))
        elif not sys.argv[1:]:
            client()
        else:
            raise ValueError('Usage: deploy.py [--server]')
    except Exception as error:
        print(f'Deployment failed: {error}', file=sys.stderr)
        sys.exit(1)
