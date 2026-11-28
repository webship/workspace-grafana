import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

import { register, assistantContext, PLUGIN, PLATFORM, COMMANDS, AGENTS } from '../src/index';

// Compiled, these tests run from dist/tests, so the package root is one folder further up.
const PKG = fs.existsSync(path.join(__dirname, '..', 'package.json')) ? path.join(__dirname, '..') : path.join(__dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(PKG, f), 'utf8');
const manifest = JSON.parse(read('package.json')).workspacePlugin;

test('the manifest names the plugin, and every file it names ships', () => {
  assert.strictEqual(manifest.name, PLUGIN);
  assert.strictEqual(PLATFORM, PLUGIN, 'the functions and the claim take the plugin\'s name');
  const named = [...manifest.commands.files, ...manifest.scripts.functions, ...manifest.scripts.args, ...manifest.scripts.machine,
    ...manifest.ai.agents, ...manifest.ai.skills, ...manifest.ai.commands, ...manifest.ai.prompts, ...manifest.features];
  for (const f of named) assert.ok(fs.existsSync(path.join(PKG, f)), `${f} is in the package`);
  assert.deepStrictEqual(manifest.commands.files.map((f: string) => path.basename(f)), COMMANDS);
  assert.deepStrictEqual(manifest.ai.agents.map((f: string) => path.basename(f, '.md')), AGENTS);
  assert.deepStrictEqual(manifest.commands.types, ['sites'], 'the commands go to sites folders only');
  const files: string[] = JSON.parse(read('package.json')).files;
  for (const f of named) assert.ok(files.includes(f.split('/')[0]), `${f} is published with the package`);
  assert.match(manifest.featuresSite, /^cmd-grafana-project\.sh ci-grafana --install --add-users --runtime docker$/, 'CI builds an app on Docker Compose for the features, with its admin');
  const machine = manifest.scripts.machine.map((f: string) => path.basename(f));
  assert.strictEqual(new Set(machine).size, machine.length, 'the machine files land in one folder, each by its own name');
  for (const f of ['docker-compose.grafana.yaml', 'grafana-db.py', 'site.feature']) assert.ok(machine.includes(f), `${f} is placed for the builder`);
});

test('the builder finds the workspace by itself, names its folder, and sources its args from where the installer puts them', () => {
  for (const f of manifest.commands.files) {
    const src = read(f);
    assert.match(src, /^#!\/usr\/bin\/env bash/, `${f} is a bash script`);
    assert.match(src, /WORKSPACE_SCRIPTS="\$\{WORKSPACE_SCRIPTS:-\$\(cd "\$\(dirname "\$\{BASH_SOURCE\[0\]\}"\)\/\.\.\/core\/scripts" && pwd\)\}"/, `${f} locates the tooling from its own path`);
    assert.match(src, /workspace\.__WORKSPACE__\.settings\.yml/, `${f} loads the settings of the folder it is installed into`);
    assert.match(src, /source \$\{WORKSPACE_SCRIPTS\}\/plugins\/grafana\/args\/arg-[a-z-]+\.sh \|\| exit 1 ;/, `${f} reads its arguments from the plugin's args`);
    const last = src.trim().split('\n').pop() as string;
    assert.match(read('scripts/functions/fun-grafana.sh'), new RegExp(`^function ${last.replace(/ ;$/, '')}\\(\\)`, 'm'), `${f} ends by calling a function the plugin defines`);
  }
  const builder = read('commands/cmd-grafana-project.sh');
  assert.match(builder, /^# workspace-name: Grafana/m, 'the builder carries the name the Build list shows');
  assert.match(builder, /^distribution_name="grafana";$/m, 'the users tools find set_grafana_users by it');
});

test('every shell script parses, and the script run in the database\'s container compiles', () => {
  for (const f of [...manifest.commands.files, ...manifest.scripts.functions, ...manifest.scripts.args, 'tests/fixtures/stand-ins.sh']) {
    const r = spawnSync('bash', ['-n', path.join(PKG, f)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${f}: ${r.stderr}`);
  }
  const py = spawnSync('python3', ['-I', '-c', 'import ast, sys; ast.parse(open(sys.argv[1]).read())', path.join(PKG, 'scripts/grafana-db.py')], { encoding: 'utf8' });
  assert.strictEqual(py.status, 0, `grafana-db.py: ${py.stderr}`);
});

test('the database script takes only Python\'s standard library, reads the database read-only, and copies it with VACUUM INTO', () => {
  const src = read('scripts/grafana-db.py');
  const imports = [...src.matchAll(/^\s*(?:import ([a-z0-9_.]+)|from ([a-z0-9_.]+) import)/gm)].map((m) => (m[1] || m[2]).split('.')[0]);
  for (const name of imports) assert.ok(['os', 're', 'sqlite3', 'sys'].includes(name), `${name} is in Python's standard library`);
  assert.match(src, /mode=%s' % \(path, 'rw' if writable else 'ro'\)/, 'the database is opened read-only unless the mark is written');
  assert.match(src, /db = connect\(source\)\n/, 'the copy reads the app\'s database read-only: it never writes to it');
  assert.match(src, /timeout=30/, 'it waits for a write of the app in progress');
  assert.match(src, /VACUUM INTO \?/, 'the copy is SQLite\'s own consistent copy');
  assert.match(src, /PRAGMA integrity_check/, 'a copy is checked whole');
  for (const t of ['dashboard', 'data_source', 'user', 'org', 'migration_log', 'alert_rule']) assert.ok(src.includes(`'${t}'`), `a Grafana database has its ${t} table`);
  assert.match(src, /PRAGMA user_version = %d/, 'a copy carries the app\'s release, which Grafana\'s database does not say');
  assert.match(src, /if mark > code:/, 'a copy of a newer Grafana is refused');
  assert.match(src, /set_mark\(path, 0\)/, 'and the mark is taken off before the copy is put back');
  assert.match(src, /\\"group\\" = 'dashboard\.grafana\.app' AND resource = 'dashboards'/, 'the dashboards counted where 12 and 13 keep them, their unified storage');
});

test('the functions carry the names the core\'s tools look for, and run the releases\' images by digest', () => {
  const src = read('scripts/functions/fun-grafana.sh');
  for (const fn of ['set_grafana_users', 'add_grafana_users', 'cancel_grafana_users', 'testing_configure_grafana', 'grafana_build',
    'grafana_is_project', 'grafana_export_db', 'grafana_import_db', 'grafana_db_extension']) {
    assert.match(src, new RegExp(`^function ${fn}\\(\\) \\{`, 'm'), `${fn} is defined`);
  }
  assert.doesNotMatch(src, /^function build_grafana\(\)/m, 'the core\'s own example function is not redefined');
  assert.match(src, /--project-type=generic --webserver-type=generic --docroot=""/, 'the app serves itself');
  assert.match(src, /--omit-containers=db/, 'DDEV\'s db is omitted: the app\'s database is its own');
  assert.match(src, /^readonly GRAFANA_RELEASE='13\.3\.2';$/m, 'the latest by default');
  for (const v of ['13_3_2', '12_4_16']) assert.match(src, new RegExp(`^readonly GRAFANA_IMAGE_${v}='docker\\.io/grafana/grafana@sha256:[0-9a-f]{64}';$`, 'm'), `${v.replace(/_/g, '.')} pinned by digest, by its whole name (Podman resolves no short name)`);
  assert.match(src, /^readonly GRAFANA_SQLITE_IMAGE='docker\.io\/library\/python@sha256:[0-9a-f]{64}';$/m, 'the database\'s container is Python\'s official image, pinned by digest');
  assert.doesNotMatch(src + read('scripts/docker-compose.grafana.yaml'), /:latest\b|grafana:[0-9]|python:[0-9]|:stable\b/, 'nothing at a moving tag');
  assert.match(src, /^readonly GRAFANA_STEPS_VERSION='\^2\.0\.\d+';$/m, 'the testing setup takes the pack\'s release line');
  assert.doesNotMatch(src, /ddev stop -y/, 'ddev stop takes no -y');
  for (const line of src.split('\n')) {
    if (/^\s*(npm|npx|node|sqlite3|grafana|grafana-cli|python3 -I \/) /.test(line)) assert.fail(`a tool of the app runs on the host: ${line.trim()}`);
  }
  assert.match(src, /printf '%s' "\$\{user_admin_password\}" \| grafana_cli admin reset-admin-password --password-from-stdin/, 'the password reaches Grafana\'s command line on its input, never as an argument');
  assert.match(src, /printf 'user = "%s:%s"\\n'[^\n]*\n[^\n]*curl -s -K -/, 'the checks give curl the password on its input, never as an argument');
  assert.match(src, /run --rm --name "\$\{name\}" --network none/, 'the database\'s container is removed after the run, and has no network');
  assert.match(src, /"\$\{tool\}" rm -f "\$\{name\}"/, 'and is removed by its name once more, should the run be cut');
});

test('register() adds the assistant context and nothing else', () => {
  const calls: string[] = [];
  const api: any = { name: 'grafana', addAssistantContext: (fn: () => string) => calls.push(fn()) };
  register(api);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0], assistantContext());
  for (const c of COMMANDS) assert.ok(calls[0].includes(c), `the assistant is told about ${c}`);
  for (const a of AGENTS) assert.ok(calls[0].includes(a), `the assistant is told about ${a}`);
  assert.ok(calls[0].includes('cmd-tools-testing.sh <name>'), 'and how an app gets the step pack');
  assert.ok(calls[0].includes('--release 12.4.16'), 'and the other line');
  assert.ok(calls[0].includes('<archive>-db.db.gz'), 'and how it is backed up');
  assert.ok(calls[0].includes('preinstalled plugins'), 'and what its settings keep off');
});

test('the docs say container-based, name only what ships, and carry no personal value', () => {
  const docs = ['README.md', ...manifest.ai.agents, 'scripts/functions/fun-grafana.sh'];
  for (const f of docs) {
    const src = read(f);
    assert.doesNotMatch(src, /DDEV-only/i, `${f}: the workspace is container-based, DDEV by default`);
    assert.doesNotMatch(src, /\/home\/(?!YOUR_USER)[a-z]/, `${f} carries no personal path`);
    const mails = src.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[a-z]{2,}/g) || [];
    for (const m of mails) assert.match(m, /@example\.(com|org)$/, `${f}: ${m} is not an example address`);
  }
  for (const c of COMMANDS) assert.ok(read('README.md').includes(c), `the README lists ${c}`);
});
