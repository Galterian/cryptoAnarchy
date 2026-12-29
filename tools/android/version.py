#!/usr/bin/env python3
"""The APK's version, set by every build (user 2026-12-10: "I should be able to get the version update on the build").

  python3 tools/android/version.py bump <debug|release> [--name patch|minor|major]
      code + 1 (godot/android/version.json, kept in the repo: Android installs an update only over a lower code);
      name = package.json "version" (--name bumps it there first); both export presets get them.
      Prints the new {code, name}.
  python3 tools/android/version.py stamp <apk> <mode>
      dist/android/version.json: what the update check reads (code, name, mode, file, size, sha256, built_at).
"""
import hashlib, json, os, re, sys, datetime

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
STATE = os.path.join(ROOT, 'godot', 'android', 'version.json')
PRESETS = os.path.join(ROOT, 'godot', 'export_presets.cfg')
PKG = os.path.join(ROOT, 'package.json')


def load(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def bump_name(name, part):
    major, minor, patch = (int(x) for x in re.match(r'^(\d+)\.(\d+)\.(\d+)', name).groups())
    if part == 'major':
        return f'{major + 1}.0.0'
    if part == 'minor':
        return f'{major}.{minor + 1}.0'
    return f'{major}.{minor}.{patch + 1}'


def bump(mode, part=None):
    with open(PKG, encoding='utf-8') as f:
        pkg_text = f.read()
    name = json.loads(pkg_text)['version']
    if part:
        new = bump_name(name, part)
        pkg_text = pkg_text.replace(f'"version": "{name}"', f'"version": "{new}"', 1)
        with open(PKG, 'w', encoding='utf-8', newline='\n') as f:
            f.write(pkg_text)
        name = new
    st = load(STATE, {'code': 1})
    code = int(st.get('code', 1)) + 1
    st = {'code': code, 'name': name, 'mode': mode, 'built_at': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
    with open(STATE, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(st, f, indent=2)
        f.write('\n')
    with open(PRESETS, encoding='utf-8') as f:
        cfg = f.read()
    cfg = re.sub(r'(?m)^version/code=.*$', f'version/code={code}', cfg)
    cfg = re.sub(r'(?m)^version/name=.*$', f'version/name="{name}"', cfg)
    with open(PRESETS, 'w', encoding='utf-8', newline='\n') as f:
        f.write(cfg)
    print(json.dumps(st))


def rules_stamp():
    """{version, from} of the rules this build carries (src/economy.mjs rulesStamp): the newest canonical version and the
    latest `from` of its sections — an app behind them warns and stops signing once they are in force."""
    r = load(os.path.join(ROOT, 'rules', 'economy.json'), {})
    can = [v for v in r.get('versions', []) if v.get('status') == 'canonical']
    if not can:
        return None
    froms = sorted(s['from'] for s in can[-1].get('data', {}).values() if isinstance(s, dict) and isinstance(s.get('from'), str))
    return {'version': can[-1]['version'], 'from': froms[-1] if froms else None}


def stamp(apk, mode):
    h = hashlib.sha256()
    with open(apk, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    st = load(STATE, {})
    out = {'code': st.get('code'), 'name': st.get('name'), 'mode': mode, 'file': os.path.basename(apk),
           'size': os.path.getsize(apk), 'sha256': h.hexdigest(), 'built_at': st.get('built_at'), 'rules': rules_stamp()}
    path = os.path.join(os.path.dirname(apk), 'version.json')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, indent=2)
        f.write('\n')
    print(f'[version] {out["name"]} ({out["code"]}, {mode}) → {path}')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] == ['bump'] and len(a) >= 2:
        bump(a[1], a[a.index('--name') + 1] if '--name' in a else None)
    elif a[:1] == ['stamp'] and len(a) == 3:
        stamp(a[1], a[2])
    else:
        print(__doc__)
        sys.exit(2)
