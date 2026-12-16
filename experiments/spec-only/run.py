"""Exercise two separately written peers on real loopback sockets. All inputs are synthetic."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import selectors
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / 'spec'))
import matrix
import extended

PY = [sys.executable, '-B']
RUBY = ['ruby', str(HERE / 'home/home.rb')]
matrix.DRIVERS['ruby'] = RUBY
EXTRA = ('go', 'java', 'rust', 'swift')


def require(condition, why):
    if not condition:
        raise RuntimeError(why)


def fingerprint(folder):
    return {f.relative_to(HERE).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
            for f in sorted((HERE / folder).rglob('*')) if f.is_file()}


def new_accounts():
    return dict(os.environ, ACP_TEST_TOKEN=secrets.token_urlsafe(32),
                ACP_TEST_OTHER_TOKEN=secrets.token_urlsafe(32))


@contextmanager
def go_server(binary, env):
    with tempfile.TemporaryFile(mode='w+t') as log, subprocess.Popen(
        [str(binary)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=log, text=True, env=env,
    ) as proc:
        try:
            with selectors.DefaultSelector() as s:
                s.register(proc.stdout, selectors.EVENT_READ)
                require(s.select(8), 'Go startup timeout')
            origin = proc.stdout.readline().strip()
            require(re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}', origin), 'Unexpected test origin')
            yield origin, log
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def suite(command, env):
    trial = subprocess.run(command, capture_output=True, text=True, timeout=100, env=env)
    result = json.loads(trial.stdout)
    require(bool(result['failed']) == bool(trial.returncode), 'Inconsistent harness status')
    return {'passed': result['passed'], 'failed': result['failed'],
            'cases': len({a['case'] for a in result['assertions']}),
            'failures': [[a['case'], a['assertion']] for a in result['assertions'] if not a['passed']]}


def run(binary, harness, homes):
    env = new_accounts()
    report = {'wire':'0.1', 'transport':'loopback HTTP', 'operator':'project',
              'sources':{**fingerprint('home'), **fingerprint('provider')}}
    report['home'] = suite(PY + [str(harness / 'home/check.py'), '--json', '--', *RUBY], os.environ)
    rows = []
    def check(home, provider, origin):
        row = {'home':home, 'provider':provider}
        for case, locale in [('lookup','en'), ('localeRefusal','en-US')]:
            try:
                matrix.client(home, origin, env['ACP_TEST_TOKEN'], locale)
                row[case] = 'pass'
            except Exception as error:
                row[case] = type(error).__name__
        rows.append(row)
    with go_server(binary, env) as (origin, _):
        report['provider'] = suite(PY + [str(harness / 'conformance.py'), '--json',
                                  '--allow-loopback', '--origin', origin], env)
        for home in ('ruby', 'python', 'typescript', *homes):
            check(home, 'go', origin)
    for provider in ('python', 'typescript'):
        env = new_accounts()
        with matrix.launch(provider, env) as origin:
            check('ruby', provider, origin)
    report['pairings'] = rows
    env = new_accounts()
    with go_server(binary, env) as (origin, log):
        token = env["ACP_TEST_TOKEN"]
        report["regional"] = extended.specialists(RUBY, origin, token, log)
        report["concurrent"] = extended.simultaneous(origin, token, log)
    report["controls"] = extended.guards(RUBY)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--also', nargs='+', choices=EXTRA, default=[])
    parser.add_argument('--harness', type=Path, default=ROOT / 'spec',
                        help='Path to a trusted checkout of the test suite')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        binary = Path(folder) / 'specialist'
        subprocess.run(['go', 'build', '-trimpath', '-buildvcs=false', '-o', str(binary), '.'],
                       cwd=HERE / 'provider', env=dict(os.environ, GOPROXY='off', GOWORK='off'),
                       check=True)
        report = run(binary, args.harness, args.also)
    print(json.dumps(report, indent=2))
    return int(report["controls"] != {
                   "badAnswer":"uncertain","badLookup":"uncertain",
                   "duplicateCredential":"no-route","duplicateCredentialExecutions":0}
               or any(report[role]['failed'] for role in ('home','provider'))
               or any(row[name] != 'pass' for row in report['pairings'] for name in ('lookup','localeRefusal')))


if __name__ == '__main__':
    sys.exit(main())
