import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import deploy

IMAGE = 'ghcr.io/cpc0101/qnq@sha256:' + 'a' * 64
REVISION = 'b' * 40

class ConfigTests(unittest.TestCase):
    def test_only_image_build_and_pull_policy_change(self):
        current = {'name': 'qnq', 'services': {'qnq': {
            'image': 'qnq-sign', 'build': {'context': '/opt/qnq'},
            'ports': [{'host_ip': '127.0.0.1', 'published': '8080', 'target': 8080}],
            'environment': {'PUBLIC_URL': 'https://qnq.minocc.top', 'SECRET': 'not-for-logs'},
            'volumes': [{'source': '/opt/qnq/data', 'target': '/app/data', 'type': 'bind'}],
            'networks': {'default': None}}, 'other': {'image': 'other:stable'}},
            'networks': {'default': {'name': 'qnq_default'}}}
        saved = copy.deepcopy(current)
        updated, managed = deploy.release_config(current, 'qnq', IMAGE)
        self.assertEqual(current, saved)
        expected = copy.deepcopy(saved)
        expected['services']['qnq'].pop('build')
        expected['services']['qnq'].update(image=IMAGE, pull_policy='never')
        self.assertEqual(updated, expected)
        self.assertEqual(managed, ['qnq'])

    def test_perpay_includes_companions_not_other_services(self):
        source = {'services': {name: {'image': name, 'volumes': ['/data']} for name in
                              ('app', 'backup', 'maintenance', 'updater', 'unrelated')}}
        updated, managed = deploy.release_config(source, 'app', IMAGE, True)
        self.assertEqual(managed, ['app', 'backup', 'maintenance', 'updater'])
        self.assertEqual(updated['services']['unrelated'], source['services']['unrelated'])

    def test_invalid_service_and_missing_backup_fail(self):
        with self.assertRaises(ValueError):
            deploy.release_config({'services': {}}, 'qnq', IMAGE)
        with self.assertRaises(ValueError):
            deploy.release_config({'services': {'app': {}}}, 'app', IMAGE, True)

    def test_stable_tag_validation_and_ordering(self):
        self.assertGreater(deploy.version('v1.10.0'), deploy.version('v1.9.9'))
        for tag in ('v1.2.3-rc.1', 'v1.2', '1.2.3', 'v1.2.3; touch /tmp/x'):
            with self.assertRaises(ValueError):
                deploy.version(tag)

class ServerTests(unittest.TestCase):
    def scenario(self, *, project='qnq', fail_up=False, fail_pull=False, wrong_revision=False,
                 no_container=False, stale=False, live_version=None):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        service = 'app' if project == 'perpay' else project
        active = [service, 'backup'] if project == 'perpay' else [service]
        source = {'services': {name: {'image': 'old:latest', 'environment': {'SECRET': 'kept'},
                   'volumes': [{'type': 'bind', 'source': str(root/'data'), 'target': '/data'}]}
                   for name in active}}
        compose_file = root/'compose.json'
        compose_file.write_text(json.dumps(source))
        if stale:
            state=root/'.auto-deploy';state.mkdir()
            (state/'last-success.json').write_text(json.dumps({'tag':'v2.0.0'}))
        container = {'Image': 'sha256:'+'c'*64, 'Config': {'Labels': {
            'com.docker.compose.project.working_dir': str(root),
            'com.docker.compose.project.config_files': str(compose_file)}}}
        if live_version:
            container['Config']['Image'] = 'ghcr.io/cpc0101/qnq:' + live_version
        calls = []
        failed = False
        def fake(args, **kwargs):
            nonlocal failed
            calls.append(args)
            if args[:4] == ['docker','ps','-a','-q']:
                return '' if no_container else 'container'
            if args[:3] == ['docker','ps','--format']:
                return '\n'.join(active)
            if args[:2] == ['docker','inspect']:
                return json.dumps([container])
            if args[:3] == ['docker','image','inspect']:
                return json.dumps([{'Config': {'Labels': {'org.opencontainers.image.revision':
                                  'd'*40 if wrong_revision else REVISION}}}])
            if args[:2] == ['docker','pull'] and fail_pull:
                raise RuntimeError('pull failed')
            if 'config' in args and '--format' in args:
                return json.dumps(source)
            if 'run-once' in args:
                return json.dumps({'backup':{'sha256':'e'*64,'name':'backup'}})
            if 'up' in args and fail_up and not failed:
                failed=True
                raise RuntimeError('up failed')
            if 'ps' in args and args[1]=='compose':
                return 'new-container'
            return ''
        request = {'project':project,'service':service,'image':IMAGE,'revision':REVISION,
                   'tag':'v1.2.3','health_path':'/api/health','registry_user':'ci','registry_token':'secret'}
        return root, source, calls, fake, request

    def test_success_preserves_source_config_and_writes_receipt(self):
        root, source, calls, fake, request = self.scenario()
        with patch.object(deploy,'run',side_effect=fake):
            deploy.server(request)
        receipt=json.loads((root/'.auto-deploy/last-success.json').read_text())
        result=json.loads(Path(receipt['compose_file']).read_text())
        self.assertEqual(result['services']['qnq']['environment'], source['services']['qnq']['environment'])
        self.assertEqual(result['services']['qnq']['volumes'], source['services']['qnq']['volumes'])
        self.assertEqual(json.loads((root/'compose.json').read_text()),source)
        self.assertEqual(Path(receipt['compose_file']).stat().st_mode & 0o777,0o600)
        self.assertFalse(any('down' in command or 'nginx' in command for command in calls))

    def test_failed_update_restores_previous_image_id(self):
        root, source, calls, fake, request=self.scenario(fail_up=True)
        with patch.object(deploy,'run',side_effect=fake), self.assertRaises(RuntimeError):
            deploy.server(request)
        ups=[command for command in calls if 'up' in command]
        self.assertEqual(len(ups),2)
        rollback=json.loads(Path(ups[1][ups[1].index('-f')+1]).read_text())
        self.assertEqual(rollback['services']['qnq']['image'],'sha256:'+'c'*64)
        self.assertFalse((root/'.auto-deploy/last-success.json').exists())

    def test_pull_or_revision_failure_does_not_stop_containers(self):
        for kwargs in ({'fail_pull':True},{'wrong_revision':True}):
            root,source,calls,fake,request=self.scenario(**kwargs)
            with patch.object(deploy,'run',side_effect=fake), self.assertRaises(RuntimeError):
                deploy.server(request)
            self.assertFalse(any('up' in command or 'stop' in command for command in calls))

    def test_missing_container_and_stale_tag_do_not_pull(self):
        for kwargs in ({'no_container':True},{'stale':True},{'live_version':'2.0.0'}):
            root,source,calls,fake,request=self.scenario(**kwargs)
            with patch.object(deploy,'run',side_effect=fake), self.assertRaises(RuntimeError):
                deploy.server(request)
            self.assertFalse(any('pull' in command for command in calls))

    def test_perpay_backup_precedes_stop_no_unsafe_rollback(self):
        root,source,calls,fake,request=self.scenario(project='perpay',fail_up=True)
        with patch.object(deploy,'run',side_effect=fake), self.assertRaises(RuntimeError):
            deploy.server(request)
        backup=next(i for i,args in enumerate(calls) if 'run-once' in args)
        stop=next(i for i,args in enumerate(calls) if 'stop' in args)
        self.assertLess(backup,stop)
        self.assertEqual(sum('up' in args for args in calls),1)
        self.assertTrue(list((root/'.auto-deploy').glob('*-backup.json')))

if __name__ == '__main__':
    unittest.main()
