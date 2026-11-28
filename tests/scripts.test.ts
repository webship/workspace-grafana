import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { spawnSync } from 'child_process';

// Compiled, these tests run from dist/tests, so the package root is one folder further up.
const PKG = fs.existsSync(path.join(__dirname, '..', 'package.json')) ? path.join(__dirname, '..') : path.join(__dirname, '..', '..');
const FUNCTIONS = path.join(PKG, 'scripts', 'functions', 'fun-grafana.sh');
const STAND_INS = path.join(PKG, 'tests', 'fixtures', 'stand-ins.sh');
const read = (f: string) => fs.readFileSync(path.join(PKG, f), 'utf8');
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `grafana-${name}-`));
const IMAGE_13 = 'docker.io/grafana/grafana@sha256:81556409ba48b2b922e0adb69a2511337d8ba7578f11962eefa6149a2d815101';
const IMAGE_12 = 'docker.io/grafana/grafana@sha256:982fa6bf18cc38280a30bf08c3b673486067d4805b25a9d4756688a689a993c7';
const SQLITE_IMAGE = (read('scripts/functions/fun-grafana.sh').match(/^readonly GRAFANA_SQLITE_IMAGE='([^']+)';$/m) || [])[1];
const MACHINE = ['docker-compose.grafana.yaml', 'grafana-db.py'];
const SQLITE_HEADER = 'SQLite format 3\u0000';

// The cucumber.js webship-js 2.0.20 scaffolds (bin/init-webship.js), as far as the testing hook reads it.
const SCAFFOLD = `module.exports = {
  default: {
    timeout: 30000,
    requireModule: ['tsx/cjs'],
    require: [
      'node_modules/webship-js/tests/step-definitions/**/*.js',          // Webship-js core step definitions.
      'tests/step-definitions/**/*.js',                                  // Your custom step definitions.
    ],
    paths: ['tests/features/**/*.feature'],
    worldParameters: {
      launchUrl: process.env.LAUNCH_URL || 'http://localhost:8080',
      minWaitTime: {
        page: 3000,
      },
    },
  },
};
`;

/** Run bash with the stand-ins and the plugin's functions sourced; every call of a stand-in is written to LOG. */
function bash(script: string, env: Record<string, string> = {}) {
  const dir = tmp('run');
  const log = path.join(dir, 'calls.log');
  const r = spawnSync('bash', ['-c', `source ${STAND_INS}\nsource ${FUNCTIONS}\n${script}`], { encoding: 'utf8', cwd: env.CWD || dir, env: { ...process.env, LOG: log, ...env } });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, dir };
}

/** The tooling folder the installer would have filled: the plugin's machine files in core/scripts/plugins/grafana. */
function tooling(root: string) {
  const scripts = path.join(root, 'core', 'scripts');
  fs.mkdirSync(path.join(scripts, 'plugins', 'grafana'), { recursive: true });
  for (const f of MACHINE) fs.copyFileSync(path.join(PKG, 'scripts', f), path.join(scripts, 'plugins', 'grafana', f));
  fs.copyFileSync(path.join(PKG, 'testing', 'site.feature'), path.join(scripts, 'plugins', 'grafana', 'site.feature'));
  return scripts;
}

/** A project folder with the testing stack scaffolded. */
function project(kind: 'app' | 'drupal', webship = '^2.0.19', scaffold = SCAFFOLD) {
  const root = tmp('plugin');
  const dir = path.join(root, 'dev', 'graphs');
  fs.mkdirSync(path.join(dir, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ddev', 'config.yaml'), `name: graphs\ntype: ${kind === 'drupal' ? 'drupal11' : 'generic'}\n`);
  if (kind === 'app') fs.writeFileSync(path.join(dir, '.ddev', 'config.grafana.yaml'), '# A Grafana app in this project.\n');
  fs.writeFileSync(path.join(dir, 'cucumber.js'), scaffold);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'graphs', devDependencies: { 'webship-js': webship } }, null, 2));
  return { root, dir, scripts: tooling(root) };
}

/** An app's folder as the builder leaves it: data/ with its database (and its search index), and the builder's own folder. */
function appFolder(release = '13.3.2') {
  const root = tmp('app');
  const dir = path.join(root, 'dev', 'graphs');
  fs.mkdirSync(path.join(dir, 'data', 'unified-search'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.webship-grafana'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.ddev'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ddev', 'config.grafana.yaml'), '#\n');
  fs.writeFileSync(path.join(dir, '.webship-grafana', 'release'), `${release}\n`);
  fs.writeFileSync(path.join(dir, 'data', 'grafana.db'), `${SQLITE_HEADER}the live database\n`);
  fs.writeFileSync(path.join(dir, 'data', 'unified-search', 'index'), 'the search index of the live database\n');
  return { root, dir, scripts: tooling(root) };
}

function loadConfig(file: string, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require(process.argv[1])))', file], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('the admin: admin, Grafana\'s own, with the workspace\'s password', () => {
  const r = bash('set_grafana_users ; echo "${users[*]}|${user_admin_name}|${user_admin_role}|${user_admin_password}|${user_admin_full_name}"');
  assert.strictEqual(r.stdout.trim(), 'admin|admin|Admin|dD.123123ddd|Webship admin');
});

test('the plugin\'s own settings: TestData on, analytics and the preinstalled plugins off unless its settings file says otherwise', () => {
  const config = tmp('config');
  const ask = (key: string, def: string) => bash(`grafana_setting ${key} ${def}`, { WORKSPACE_CONFIG: config }).stdout.trim();
  const all = () => [ask('testdata', 'on'), ask('analytics', 'off'), ask('preinstall', 'off')];
  assert.deepStrictEqual(all(), ['on', 'off', 'off'], 'with no settings file, the defaults');
  fs.copyFileSync(path.join(PKG, 'config', 'plugin.grafana.settings.yml'), path.join(config, 'plugin.grafana.settings.yml'));
  assert.deepStrictEqual(all(), ['on', 'off', 'off'], 'the template says the same');
  fs.writeFileSync(path.join(config, 'plugin.grafana.settings.yml'), 'grafana:\n  testdata: "off"   # none\n  analytics: "on"\n  preinstall: "on"\n');
  assert.deepStrictEqual(all(), ['off', 'on', 'on']);
  assert.strictEqual(bash('grafana_flag analytics off', { WORKSPACE_CONFIG: config }).stdout.trim(), 'true');
  const template = read('config/plugin.grafana.settings.yml');
  assert.match(template, /drilldown apps[\s\S]*advisor/, 'the template says what "off" leaves out');
  assert.match(template, /keeps every\s+(#\s+)?data source type the image bundles/, 'and what stays');
});

test('the testing hook adds the step pack, the webship-js it needs, the account, the app\'s address, the errors Grafana expects, and a first feature, once', () => {
  const p = project('app');
  const run = () => bash(`PROJECT_NAME=graphs testing_configure_grafana ${p.dir}`, { WORKSPACE_SCRIPTS: p.scripts });
  const r = run();
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const pkg = JSON.parse(fs.readFileSync(path.join(p.dir, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.devDependencies['@webship-js/grafana-steps'], '^2.0.1');
  assert.strictEqual(pkg.devDependencies['webship-js'], '^2.0.20', 'the scaffold\'s older webship-js raised to the one the pack needs');
  assert.match(r.stdout, /webship-js \^2\.0\.20 \(the pack needs it; it was \^2\.0\.19\)/);
  const src = fs.readFileSync(path.join(p.dir, 'cucumber.js'), 'utf8');
  assert.ok(src.indexOf("'node_modules/@webship-js/grafana-steps/tests/step-definitions/**/*.js',") > src.indexOf("'node_modules/webship-js/tests/step-definitions/**/*.js'"), 'the pack\'s steps after webship-js\'s own');
  const wp = loadConfig(path.join(p.dir, 'cucumber.js')).default.worldParameters;
  assert.deepStrictEqual(wp.users, { admin: { username: 'admin', password: 'dD.123123ddd' } });
  assert.strictEqual(loadConfig(path.join(p.dir, 'cucumber.js'), { GRAFANA_ADMIN_PASSWORD: 'another' }).default.worldParameters.users.admin.password, 'another');
  assert.strictEqual(wp.launchUrl, 'https://graphs.ddev.site', 'the app\'s address where the scaffold had its placeholder');
  assert.strictEqual(loadConfig(path.join(p.dir, 'cucumber.js'), { LAUNCH_URL: 'http://127.0.0.1:43210' }).default.worldParameters.launchUrl, 'http://127.0.0.1:43210', 'LAUNCH_URL still wins');
  assert.deepStrictEqual(Object.keys(wp.javascript), ['ignore'], 'only the ignore: the mode stays webship-js\'s own');
  const ignore = new RegExp(wp.javascript.ignore);
  for (const left of [
    'Failed to load resource: the server responded with a status of 404 (Not Found) @ https://graphs.ddev.site/apis/userstorage.grafana.app/v0alpha1/namespaces/default/user-storage/grafana-page-history:u1',
    'Failed to load resource: the server responded with a status of 501 (Not Implemented) @ https://graphs.ddev.site/apis/quotas.grafana.app/v0alpha1/namespaces/default/usage?group=folder.grafana.app&resource=folders',
    'Failed to load resource: the server responded with a status of 404 (Not Found) @ https://graphs.ddev.site/api/gnet/plugins/grafana-testdata-datasource/versions/13.3.1',
    'Failed to load resource: the server responded with a status of 401 (Unauthorized) @ https://graphs.ddev.site/login',
    'Failed to load resource: the server responded with a status of 401 () @ https://graphs.ddev.site/login',
  ]) assert.ok(ignore.test(left), `left out: ${left}`);
  for (const kept of [
    'Failed to load resource: the server responded with a status of 500 (Internal Server Error) @ https://graphs.ddev.site/api/dashboards/uid/x',
    'Failed to load resource: the server responded with a status of 401 (Unauthorized) @ https://graphs.ddev.site/api/user',
    'Failed to load resource: the server responded with a status of 401 () @ https://graphs.ddev.site/api/user',
    'TypeError: Cannot read properties of undefined',
  ]) assert.ok(!ignore.test(kept), `kept: ${kept}`);
  assert.strictEqual(fs.readFileSync(path.join(p.dir, 'tests', 'features', 'site.feature'), 'utf8'), read('testing/site.feature'));
  const before = fs.readFileSync(path.join(p.dir, 'cucumber.js'), 'utf8') + fs.readFileSync(path.join(p.dir, 'package.json'), 'utf8');
  const again = run();
  assert.strictEqual(again.status, 0, again.stderr);
  assert.strictEqual(fs.readFileSync(path.join(p.dir, 'cucumber.js'), 'utf8') + fs.readFileSync(path.join(p.dir, 'package.json'), 'utf8'), before, 'a second run changes nothing');
  const newer = project('app', '^2.0.21');
  bash(`PROJECT_NAME=graphs testing_configure_grafana ${newer.dir}`, { WORKSPACE_SCRIPTS: newer.scripts });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(newer.dir, 'package.json'), 'utf8')).devDependencies['webship-js'], '^2.0.21', 'a newer webship-js is kept');
});

test('the testing hook fills an empty ignore, and leaves an ignore of the project\'s own as it is', () => {
  const withBlock = SCAFFOLD.replace("launchUrl: process.env.LAUNCH_URL || 'http://localhost:8080',", "launchUrl: process.env.LAUNCH_URL || 'http://localhost:8080',\n      javascript: {\n        mode: 'fail',\n        ignore: '',\n      },");
  const empty = project('app', '^2.0.20', withBlock);
  assert.strictEqual(bash(`PROJECT_NAME=graphs testing_configure_grafana ${empty.dir}`, { WORKSPACE_SCRIPTS: empty.scripts }).status, 0);
  const js = loadConfig(path.join(empty.dir, 'cucumber.js')).default.worldParameters.javascript;
  assert.strictEqual(js.mode, 'fail', 'the project\'s mode is kept');
  assert.match(js.ignore, /user-storage/);
  const own = project('app', '^2.0.20', withBlock.replace("ignore: '',", "ignore: 'favicon',"));
  const r = bash(`PROJECT_NAME=graphs testing_configure_grafana ${own.dir}`, { WORKSPACE_SCRIPTS: own.scripts });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(loadConfig(path.join(own.dir, 'cucumber.js')).default.worldParameters.javascript.ignore, 'favicon', 'an ignore of its own is left as it is');
  assert.match(r.stdout, /its javascript block has an ignore of its own; add Grafana's to it:\n {4}apis\/userstorage/);
});

test('the testing hook waits for the testing stack, and leaves any other project alone', () => {
  const p = project('app');
  fs.rmSync(path.join(p.dir, 'cucumber.js'));
  const r = bash(`testing_configure_grafana ${p.dir}`, { WORKSPACE_SCRIPTS: p.scripts });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /cucumber\.js is not here yet — run the testing setup again once webship-js is scaffolded/);
  const d = project('drupal');
  const before = fs.readFileSync(path.join(d.dir, 'cucumber.js'), 'utf8') + fs.readFileSync(path.join(d.dir, 'package.json'), 'utf8');
  const other = bash(`testing_configure_grafana ${d.dir}`, { WORKSPACE_SCRIPTS: d.scripts });
  assert.strictEqual(other.status, 0);
  assert.strictEqual(other.stdout, '');
  assert.strictEqual(fs.readFileSync(path.join(d.dir, 'cucumber.js'), 'utf8') + fs.readFileSync(path.join(d.dir, 'package.json'), 'utf8'), before);
});

test('on DDEV: the app\'s service from the plugin\'s compose file, its image by digest and its settings in .env, and the builder\'s mark', () => {
  const root = tmp('ddev');
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(path.join(scripts, 'plugins', 'grafana'), { recursive: true });
  const missing = bash(`grafana_write_ddev_config ${root}/p ${IMAGE_13} 13.3.2 https://p.ddev.site`, { WORKSPACE_SCRIPTS: scripts });
  assert.strictEqual(missing.status, 1);
  assert.match(missing.stdout, /docker-compose\.grafana\.yaml is not in .*: install the plugin \(plugins\.sh --install grafana\)\./);
  fs.copyFileSync(path.join(PKG, 'scripts', 'docker-compose.grafana.yaml'), path.join(scripts, 'plugins', 'grafana', 'docker-compose.grafana.yaml'));
  const r = bash(`grafana_write_ddev_config ${root}/p ${IMAGE_13} 13.3.2 https://p.ddev.site`, { WORKSPACE_SCRIPTS: scripts });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const ddev = path.join(root, 'p', '.ddev');
  assert.strictEqual(fs.readFileSync(path.join(ddev, 'docker-compose.grafana.yaml'), 'utf8'), read('scripts/docker-compose.grafana.yaml'));
  assert.strictEqual(fs.readFileSync(path.join(ddev, '.env'), 'utf8'), `GRAFANA_IMAGE=${IMAGE_13}\nGRAFANA_ROOT_URL=https://p.ddev.site\nGRAFANA_ANALYTICS=false\nGRAFANA_PREINSTALL_DISABLED=true\n`);
  assert.match(fs.readFileSync(path.join(ddev, 'config.grafana.yaml'), 'utf8'), /^# A Grafana app in this project \(Grafana 13\.3\.2\)/m);
});

test('the compose file: the app as the project\'s user with the image\'s own start, its data in the project, restarted on a crash, the address sent to it', () => {
  const y = read('scripts/docker-compose.grafana.yaml');
  assert.match(y, /^ {2}grafana:\n {4}image: "\$\{GRAFANA_IMAGE\}"$/m);
  assert.match(y, /^ {4}user: "\$\{DDEV_UID\}:\$\{DDEV_GID\}"$/m, 'the files it writes are the project\'s own');
  assert.match(y, /^ {6}- \$\{DDEV_APPROOT\}:\/var\/www\/html$/m, 'the project where the web container has it on every runtime');
  assert.match(y, /^ {4}restart: on-failure$/m, 'a crash brings the container back');
  assert.match(y, /^ {4}init: true$/m, 'an init passes a stop on to Grafana');
  assert.doesNotMatch(y, /entrypoint:|command:/, 'the image\'s own start (/run.sh)');
  for (const [key, value] of [['GF_PATHS_DATA', '/var/www/html/data'], ['GF_PATHS_PLUGINS', '/var/www/html/data/plugins'], ['GF_PATHS_PROVISIONING', '/var/www/html/provisioning'],
    ['GF_SERVER_ROOT_URL', '"${GRAFANA_ROOT_URL}"'], ['GF_ANALYTICS_REPORTING_ENABLED', '"${GRAFANA_ANALYTICS}"'], ['GF_ANALYTICS_CHECK_FOR_UPDATES', '"${GRAFANA_ANALYTICS}"'],
    ['GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES', '"${GRAFANA_ANALYTICS}"'], ['GF_NEWS_NEWS_FEED_ENABLED', '"${GRAFANA_ANALYTICS}"'], ['GF_PLUGINS_PREINSTALL_DISABLED', '"${GRAFANA_PREINSTALL_DISABLED}"']]) {
    assert.ok(y.includes(`\n      ${key}: ${value}\n`), `${key}: ${value}`);
  }
  assert.match(y, /VIRTUAL_HOST: \$\{DDEV_HOSTNAME\}\n {6}HTTP_EXPOSE: "80:3000"\n {6}HTTPS_EXPOSE: "443:3000"/);
  assert.match(y, /test: \["CMD-SHELL", "curl -fsS -o \/dev\/null http:\/\/127\.0\.0\.1:3000\/api\/health"\]/, 'ready once its health check answers');
  assert.match(y, /- HTTP_EXPOSE=8093:80,8025:8025\n {6}- HTTPS_EXPOSE=8457:80,8026:8025/, 'the web container leaves 80 and 443 to the app, and keeps the mail catcher');
  assert.doesNotMatch(y, /^volumes:/m, 'no volume of its own: the data is the project\'s');
  assert.doesNotMatch(y, /:latest\b/, 'nothing by a moving tag');
});

/** The core's runtime layer, as far as the builder asks it. */
const layer = (rt: string, url: string) => [
  `runtime_of() { echo ${rt} ; }`,
  `rt_url() { echo ${url} ; }`,
  'rt_is_platform() { [ "$2" = grafana ] ; }',
  'rt_claim() { echo "rt_claim $*" >> "${LOG}" ; }',
  'rt_stack() { echo "rt_stack $*" >> "${LOG}" ; }',
  'rt_web_build() { echo "rt_web_build $1: $(grep -v \'^#\' | tr \'\\n\' \' \')" >> "${LOG}" ; }',
  'rt_serve() { echo "rt_serve $1" >> "${LOG}" ; printf "%s\\n" "$2" > "${LOG%/*}/serve.txt" ; }',
].join('\n');

/** A build of "graphs" in a fresh workspace folder with the stand-ins; `layer` stands for the core's runtime layer. */
function build(opts: { layer?: string; env?: Record<string, string> } = {}) {
  const root = tmp('build');
  fs.mkdirSync(path.join(root, 'dev'), { recursive: true });
  const scripts = tooling(root);
  const r = bash(`${opts.layer || ''}\nPROJECT_NAME=\${NAME:-graphs}\ngrafana_build`, { WORKSPACE_ROOT: root, WORKSPACE_SCRIPTS: scripts, WORKSPACE_CONFIG: path.join(root, 'core', 'config'), doc_name: 'dev', RUNTIME: '_none_', RELEASE: '13.3.2', INSTALL: 'yes', ADD_USERS: 'yes', LAUNCH: '', ...(opts.env || {}) });
  const serveLine = path.join(r.dir, 'serve.txt');
  return { ...r, root, project: path.join(root, 'dev', 'graphs'), serve: fs.existsSync(serveLine) ? fs.readFileSync(serveLine, 'utf8') : '' };
}

test('a new app on DDEV: its service, its data and provisioning folders, its own folder, started and checked, its admin given the workspace\'s password', () => {
  const b = build();
  assert.strictEqual(b.status, 0, b.stderr + b.stdout);
  assert.ok(fs.statSync(path.join(b.project, 'data')).isDirectory(), 'the data folder is the project\'s');
  for (const f of ['access-control', 'alerting', 'dashboards', 'datasources', 'notifiers', 'plugins']) assert.ok(fs.statSync(path.join(b.project, 'provisioning', f)).isDirectory(), `provisioning/${f}`);
  const testdata = fs.readFileSync(path.join(b.project, 'provisioning', 'datasources', 'testdata.yaml'), 'utf8');
  assert.match(testdata, /^apiVersion: 1\ndatasources:\n {2}- name: TestData\n {4}type: grafana-testdata-datasource\n {4}uid: testdata\n {4}access: proxy\n {4}isDefault: true\n {4}editable: true$/m, 'the TestData data source, the default one, editable in the app\'s pages');
  assert.match(b.calls, /^ddev config --project-type=generic --webserver-type=generic --docroot= --project-name=graphs --omit-containers=db --auto$/m);
  assert.ok(fs.existsSync(path.join(b.project, '.ddev', 'docker-compose.grafana.yaml')));
  assert.strictEqual(fs.readFileSync(path.join(b.project, '.ddev', '.env'), 'utf8'), `GRAFANA_IMAGE=${IMAGE_13}\nGRAFANA_ROOT_URL=https://graphs.ddev.site\nGRAFANA_ANALYTICS=false\nGRAFANA_PREINSTALL_DISABLED=true\n`);
  const own = path.join(b.project, '.webship-grafana');
  assert.strictEqual(fs.statSync(own).mode & 0o777, 0o700, 'the builder\'s own folder is only yours to read');
  assert.strictEqual(fs.readFileSync(path.join(own, 'release'), 'utf8'), '13.3.2\n');
  assert.strictEqual(fs.readFileSync(path.join(own, 'grafana-db.py'), 'utf8'), read('scripts/grafana-db.py'));
  assert.match(b.calls, /^ddev start -y$/m);
  assert.match(b.calls, /^ddev exec -s grafana -d \/var\/www\/html curl -s http:\/\/127\.0\.0\.1:3000\/api\/health$/m);
  assert.match(b.calls, /^ddev exec -s grafana -d \/var\/www\/html env GF_PATHS_DATA=\/var\/www\/html\/data GF_PATHS_PLUGINS=\/var\/www\/html\/data\/plugins GF_PATHS_PROVISIONING=\/var\/www\/html\/provisioning grafana cli --homepath \/usr\/share\/grafana --config \/etc\/grafana\/grafana\.ini admin reset-admin-password --password-from-stdin$/m);
  assert.match(b.calls, /^cli input dD\.123123ddd$/m, 'the password on the command line\'s input');
  assert.match(b.calls, /^curl config user = "admin:dD\.123123ddd" for \/api\/user$/m, 'and on curl\'s input for the check');
  assert.match(b.calls, /^curl config user = "admin:dD\.123123ddd" for \/api\/datasources\/uid\/testdata$/m);
  assert.doesNotMatch(b.calls, /^ddev [^\n]*dD\.123123ddd/m, 'never on a command line');
  assert.doesNotMatch(b.stdout + b.stderr, /dD\.123123ddd/, 'and never printed');
  assert.match(b.stdout, /^ {2}The admin signs in with the workspace's password\.$/m);
  assert.match(b.stdout, /^ {2}The TestData data source is there, the default one\.$/m);
  const order = ['drop_database', 'ddev config', 'ddev start -y', '/api/health', 'reset-admin-password', 'for /api/user', 'for /api/datasources/uid/testdata'].map((s) => b.calls.indexOf(s));
  assert.ok(order.every((i) => i >= 0), b.calls);
  assert.deepStrictEqual([...order].sort((x, y) => x - y), order, 'in order');
  assert.match(b.stdout, /^Starting the app: Grafana 13\.3\.2 on ddev, its data in data\/ \(TestData on, analytics off, preinstalled plugins off\)\.$/m);
  assert.match(b.stdout, /^dev graphs is served: Grafana 13\.3\.2, its data in data\/\.$/m);
  assert.match(b.stdout, /^Go to https:\/\/graphs\.ddev\.site$/m);
});

test('--release 12.4.16 runs the last of 12.x, from its own image by digest; the settings change the app the builder makes', () => {
  const b = build({ env: { RELEASE: '12.4.16' } });
  assert.strictEqual(b.status, 0, b.stderr + b.stdout);
  assert.match(fs.readFileSync(path.join(b.project, '.ddev', '.env'), 'utf8'), new RegExp(`^GRAFANA_IMAGE=${IMAGE_12.replace(/[.]/g, '\\.')}$`, 'm'));
  assert.strictEqual(fs.readFileSync(path.join(b.project, '.webship-grafana', 'release'), 'utf8'), '12.4.16\n');
  assert.match(b.stdout, /is served: Grafana 12\.4\.16/);
  const root = tmp('settings');
  fs.mkdirSync(path.join(root, 'core', 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'core', 'config', 'plugin.grafana.settings.yml'), 'grafana:\n  testdata: "off"\n  analytics: "on"\n  preinstall: "on"\n');
  const on = build({ env: { WORKSPACE_CONFIG: path.join(root, 'core', 'config') } });
  assert.strictEqual(on.status, 0, on.stderr + on.stdout);
  assert.ok(!fs.existsSync(path.join(on.project, 'provisioning', 'datasources', 'testdata.yaml')), 'testdata "off": no TestData');
  assert.doesNotMatch(on.calls, /for \/api\/datasources\/uid\/testdata/, 'and none looked for');
  assert.match(fs.readFileSync(path.join(on.project, '.ddev', '.env'), 'utf8'), /^GRAFANA_ANALYTICS=true\nGRAFANA_PREINSTALL_DISABLED=false$/m);
});

test('an admin the password does not sign in fails the build; without --add-users or --install less is done', () => {
  const refused = build({ env: { FAIL: 'signin' } });
  assert.strictEqual(refused.status, 1, 'an app whose admin the workspace\'s password does not sign in fails the build');
  assert.match(refused.stdout, /The admin does not sign in with the workspace's password \(the app answered 401\)\./);
  const cli = build({ env: { FAIL: 'cli' } });
  assert.strictEqual(cli.status, 1);
  assert.match(cli.stdout, /Grafana's command line did not take the admin's password\./);
  const install = build({ env: { ADD_USERS: '' } });
  assert.strictEqual(install.status, 0, install.stderr + install.stdout);
  assert.match(install.calls, /\/api\/health/);
  assert.doesNotMatch(install.calls, /reset-admin-password/, 'the admin keeps Grafana\'s own first password');
  assert.match(install.stdout, /Its admin is "admin" with Grafana's own first password, which Grafana asks to change at the first sign-in;\n {2}or give it the workspace's with: bash cmd-tools-add-users\.sh graphs grafana/);
  const b = build({ env: { INSTALL: '', ADD_USERS: '' } });
  assert.strictEqual(b.status, 0, b.stderr + b.stdout);
  assert.doesNotMatch(b.calls, /^ddev start|ddev exec/m, 'nothing is started');
  assert.match(b.stdout, /Serve it with: cd graphs && ddev start/);
});

test('a bad name, a release it does not run, an unproven runtime, a workspace without the runtimes or the database hook stop the build first', () => {
  for (const [env, layerOf, message] of [
    [{ NAME: 'Graphs_1' }, '', /The project name Graphs_1 must be small letters, digits and dashes/],
    [{ RELEASE: '11.6.0' }, '', /Grafana 11\.6\.0 is not a release this builder runs: --release 13\.3\.2 or 12\.4\.16\. Nothing was changed\./],
    [{ RUNTIME: 'docker' }, '', /--runtime docker needs a Webship Workspace with the container runtimes \(webship\/workspace#694\)/],
    [{}, layer('lando', 'http://127.0.0.1:43212'), /builds on DDEV, Docker Compose, Podman and Kubernetes for now \(--runtime ddev, docker, podman or kubernetes\), not on lando/],
    [{}, 'runtime_of() { echo docker ; }', /Grafana on docker needs a Webship Workspace whose runtimes take an application's own image \(webship\/workspace#841\)/],
    [{}, 'unset -f export_project_db', /it needs Webship Workspace 1\.0\.42 or newer \(webship\/workspace#937\)\. Update the workspace\. Nothing was changed\./],
  ] as Array<[Record<string, string>, string, RegExp]>) {
    const b = build({ env, layer: layerOf });
    assert.strictEqual(b.status, 1, JSON.stringify(env) + b.stdout);
    assert.match(b.stdout, message);
    assert.strictEqual(b.calls, '', `nothing ran: ${JSON.stringify(env)}`);
    assert.ok(!fs.existsSync(b.project), 'no project folder was made');
  }
});

for (const [rt, url] of [['docker', 'http://127.0.0.1:43210'], ['podman', 'http://127.0.0.1:43211'], ['kubernetes', 'http://172.18.0.2:30080']]) {
  test(`on ${rt}: the app's image as the stack, its own start as the web container's server, with the settings; never a ddev.site`, () => {
    const b = build({ layer: layer(rt, url), env: { RUNTIME: rt } });
    assert.strictEqual(b.status, 0, b.stderr + b.stdout);
    assert.match(b.calls, /^rt_claim grafana$/m);
    assert.ok(b.calls.includes(`\nrt_stack image ${IMAGE_13}\n`), b.calls);
    assert.match(b.calls, /^rt_web_build grafana: ENTRYPOINT \[\] $/m, 'the image\'s entrypoint would take the runtime\'s start as its arguments');
    assert.ok(b.calls.indexOf('rt_stack image') < b.calls.indexOf('rt_web_build'), 'after the stack');
    assert.match(b.calls, /^rt_serve 3000$/m);
    assert.strictEqual(b.serve, `export TZ=Etc/UTC GF_PATHS_DATA=/var/www/html/data GF_PATHS_PLUGINS=/var/www/html/data/plugins GF_PATHS_PROVISIONING=/var/www/html/provisioning GF_SERVER_ROOT_URL=${url} GF_ANALYTICS_REPORTING_ENABLED=false GF_ANALYTICS_CHECK_FOR_UPDATES=false GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false GF_NEWS_NEWS_FEED_ENABLED=false GF_PLUGINS_PREINSTALL_DISABLED=true && exec /run.sh\n`);
    assert.ok(b.calls.indexOf('ddev config') < b.calls.indexOf('rt_claim'), 'the claim after the runtime\'s files are written');
    assert.match(b.calls, /^ddev exec -s web -d \/var\/www\/html env GF_PATHS_DATA=\/var\/www\/html\/data [^\n]*grafana cli [^\n]*reset-admin-password --password-from-stdin$/m, 'the admin\'s password in the web container, on the project\'s data');
    assert.ok(!fs.existsSync(path.join(b.project, '.ddev', 'docker-compose.grafana.yaml')), 'no DDEV file');
    assert.ok(fs.existsSync(path.join(b.project, 'provisioning', 'datasources', 'testdata.yaml')), 'the same provisioning');
    assert.match(b.stdout, new RegExp(`^Go to ${url.replace(/[.:/]/g, '\\$&')}$`, 'm'));
    assert.doesNotMatch(b.stdout, /ddev\.site/);
  });
}

test('a project of the builder is known by DDEV\'s file, else by the core\'s rt_is_platform', () => {
  const p = project('app');
  assert.strictEqual(bash(`grafana_is_project ${p.dir}`).status, 0);
  fs.rmSync(path.join(p.dir, '.ddev', 'config.grafana.yaml'));
  assert.strictEqual(bash(`grafana_is_project ${p.dir}`).status, 1);
  assert.strictEqual(bash(`rt_is_platform() { [ "$1" = ${p.dir} ] && [ "$2" = grafana ] ; } ; grafana_is_project ${p.dir}`).status, 0);
});

test('the users tools: add-users gives the admin the workspace\'s password and checks it; cancel-users changes nothing', () => {
  const a = appFolder();
  const env = { WORKSPACE_ROOT: a.root, WORKSPACE_SCRIPTS: a.scripts, doc_name: 'dev' };
  const add = bash('PROJECT_NAME=graphs ; add_grafana_users', env);
  assert.strictEqual(add.status, 0, add.stderr + add.stdout);
  assert.match(add.stdout, /User name: admin \(Grafana's own admin\)\n.*User role: Admin \(the server's admin, made by Grafana at its first start\)\n.*User password: the workspace's \(set_grafana_users\), not printed/);
  assert.doesNotMatch(add.stdout, /dD\.123123ddd/);
  assert.match(add.calls, /reset-admin-password[\s\S]*for \/api\/user[\s\S]*for \/api\/datasources\/uid\/testdata/, 'the password given, then the app checked');
  const down = bash('PROJECT_NAME=graphs ; add_grafana_users', { ...env, FAIL: 'down' });
  assert.notStrictEqual(down.status, 0);
  assert.match(down.stdout, /The app of graphs does not answer: start it first/);
  const missing = bash('PROJECT_NAME=graphs ; add_grafana_users', { ...env, FAIL: 'testdata' });
  assert.notStrictEqual(missing.status, 0);
  assert.match(missing.stdout, /The TestData data source is not there \(the app answered 404\)\./);
  const cancel = bash('PROJECT_NAME=graphs ; cancel_grafana_users', env);
  assert.strictEqual(cancel.status, 0);
  assert.match(cancel.stdout, /admin: the admin of a Grafana app is the one Grafana makes at its first start; it stays\. Nothing was changed\./);
  assert.strictEqual(cancel.calls, '', 'nothing ran');
});

test('Backup: a copy of the database by SQLite in a short-lived container, as the project\'s user and without a network, gzipped; the copy gone', () => {
  const a = appFolder();
  for (const [name, stopped] of [['a.db.gz', ''], ['before-remove.sql.gz', ''], ['s.db.gz', 'yes']]) {
    const r = bash(`grafana_export_db ${a.root}/${name}`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts, STOPPED: stopped });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.strictEqual(zlib.gunzipSync(fs.readFileSync(path.join(a.root, name))).toString(), `${SQLITE_HEADER}the live database\n`, 'the database, gzipped');
    const uid = `${process.getuid ? process.getuid() : 0}:${process.getgid ? process.getgid() : 0}`;
    const run = new RegExp(`^docker run --rm --name webship-grafana-db-graphs-\\d+ --network none --user ${uid} -v ${a.dir.replace(/[.]/g, '\\.')}/data:/data -v ${a.dir.replace(/[.]/g, '\\.')}/\\.webship-grafana/grafana-db\\.py:/grafana-db\\.py:ro ${(SQLITE_IMAGE || 'none').replace(/[.]/g, '\\.')} python3 -I /grafana-db\\.py copy /data/grafana\\.db /data/\\.webship-copy-\\d+\\.db 13\\.3\\.2$`, 'm');
    assert.match(r.calls, run);
    assert.match(r.calls, /^docker rm -f webship-grafana-db-graphs-\d+$/m, 'the container removed by its name once more');
    assert.doesNotMatch(r.calls, /^ddev (start|stop)/m, 'the app is neither started nor stopped: the copy reads its file');
    assert.deepStrictEqual(fs.readdirSync(path.join(a.dir, 'data')).filter((f) => f.startsWith('.webship-')), [], 'no copy is left in data/');
    assert.match(r.stdout, new RegExp(`The database of graphs \\(Grafana 13\\.3\\.2, grafana\\.db\\) is in ${a.root}/${name.replace(/\./g, '\\.')}: a copy taken while it ran \\(VACUUM INTO\\), gzipped; a database of Grafana 13\\.3\\.2: 1 dashboard, 1 data source, 0 alert rules, 1 account\\.`));
  }
  assert.strictEqual(bash('grafana_db_extension').stdout.trim(), '.db.gz');
});

test('Backup on Podman keeps the project\'s user in its container; a copy that fails leaves no file; no database, no backup', () => {
  const a = appFolder();
  let r = bash(`runtime_of() { echo podman ; } ; grafana_export_db ${a.root}/p.db.gz`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.calls, /^podman run --rm --name webship-grafana-db-graphs-\d+ --network none --userns=keep-id --user \d+:\d+ /m);
  assert.doesNotMatch(r.calls, /^docker /m);
  r = bash(`grafana_export_db ${a.root}/f.db.gz`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts, FAIL: 'copy' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /database is locked\nThe database of graphs could not be copied to f\.db\.gz\./);
  assert.ok(!fs.existsSync(path.join(a.root, 'f.db.gz')), 'no file is left');
  fs.rmSync(path.join(a.dir, 'data', 'grafana.db'));
  r = bash(`grafana_export_db ${a.root}/n.db.gz`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /graphs has no database yet \(data\/grafana\.db\)/);
});

test('Restore: the copy checked for the app\'s release, the app stopped, the old database and its search index kept aside until the app answers', () => {
  const a = appFolder();
  const file = path.join(a.root, 'b.db.gz');
  fs.writeFileSync(file, zlib.gzipSync(`${SQLITE_HEADER}the backup's database\n`));
  fs.writeFileSync(path.join(a.dir, 'data', 'grafana.db-journal'), 'a journal of a cut write\n');
  const r = bash(`grafana_import_db ${file}`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.calls, /python3 -I \/grafana-db\.py check \/data\/\.webship-restore-\d+\.db 13\.3\.2$/m, 'checked for the app\'s release');
  const at = ['grafana-db.py check', 'ddev stop', 'ddev start -y', 'api/health'].map((s) => r.calls.indexOf(s));
  assert.ok(at.every((i) => i >= 0) && at[0] < at[1] && at[1] < at[2] && at[2] < at[3], r.calls);
  assert.strictEqual(fs.readFileSync(path.join(a.dir, 'data', 'grafana.db'), 'utf8'), `${SQLITE_HEADER}the backup's database\n`);
  assert.ok(!fs.existsSync(path.join(a.dir, 'data', 'grafana.db-journal')), 'the old journal is not read into the copy');
  assert.ok(!fs.existsSync(path.join(a.dir, 'data', 'unified-search')), 'the search index is built again from the copy');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dir, 'data')).filter((f) => f.startsWith('.webship-')), [], 'nothing of the restore is left in data/');
  assert.match(r.stdout, /This replaces the database of graphs \(Grafana 13\.3\.2, grafana\.db\) with b\.db\.gz, a database of Grafana 12\.4\.16: 3 dashboards, 2 data sources, 1 alert rule, 1 account; the rest of data\/ stays as it is\./);
  assert.match(r.stdout, /The database of graphs is now b\.db\.gz\./);
  assert.doesNotMatch(r.calls.slice(r.calls.indexOf('ddev start -y')), /ddev stop/, 'a running app is left running');
  const stopped = appFolder();
  const s = bash(`grafana_import_db ${file}`, { CWD: stopped.dir, WORKSPACE_SCRIPTS: stopped.scripts, STOPPED: 'yes' });
  assert.strictEqual(s.status, 0, s.stderr + s.stdout);
  assert.match(s.calls, /ddev start -y[\s\S]*ddev stop/, 'a stopped app is started on the copy to check it, and stopped again');
});

test('Restore refuses what is not a copy of a Grafana database, or one of a newer Grafana, and changes nothing; an app that does not start gets its old files back', () => {
  const a = appFolder();
  const live = () => fs.readFileSync(path.join(a.dir, 'data', 'grafana.db'), 'utf8');
  const before = live();
  fs.writeFileSync(path.join(a.root, 'notes.db.gz'), 'not gzipped');
  fs.writeFileSync(path.join(a.root, 'sql.sql.gz'), zlib.gzipSync('-- a dump of SQL\nCREATE TABLE x ();\n'));
  for (const file of ['notes.db.gz', 'sql.sql.gz']) {
    const r = bash(`grafana_import_db ${a.root}/${file}`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts });
    assert.strictEqual(r.status, 1, file);
    assert.match(r.stderr, /is not a copy of a Grafana database \(a gzipped SQLite database, as the plugin's Backup writes it\)\. Nothing was changed\./);
    assert.strictEqual(r.calls, '', `nothing ran: ${file}`);
  }
  const file = path.join(a.root, 'newer.db.gz');
  fs.writeFileSync(file, zlib.gzipSync(`${SQLITE_HEADER}a database of a newer Grafana\n`));
  let r = bash(`grafana_import_db ${file}`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts, FAIL: 'check' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /It is a copy of Grafana 13\.3\.2, newer than this app's 13\.3\.2: an app takes a copy of its own release or an older one\.\nnewer\.db\.gz cannot be put back into graphs \(Grafana 13\.3\.2\)\. Nothing was changed\./);
  assert.doesNotMatch(r.calls, /^ddev (stop|start)/m, 'the app was not stopped');
  assert.strictEqual(live(), before, 'the database as it was');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dir, 'data')).filter((f) => f.startsWith('.webship-')), [], 'no copy is left');
  r = bash(`grafana_import_db ${file}`, { CWD: a.dir, WORKSPACE_SCRIPTS: a.scripts, FAIL: 'start' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /The app did not start on newer\.db\.gz: the database of graphs is as it was\./);
  assert.strictEqual(live(), before, 'the old database back');
  assert.ok(fs.existsSync(path.join(a.dir, 'data', 'unified-search', 'index')), 'and its search index');
  assert.deepStrictEqual(fs.readdirSync(path.join(a.dir, 'data')).filter((f) => f.startsWith('.webship-')), [], 'nothing of the restore is left');
});

test('the builder takes the releases and the runtimes it is proven on, and the flags of every builder', () => {
  const args = read('scripts/args/arg-grafana.sh');
  const parser = args.slice(args.indexOf('\n', args.indexOf('<<ARGEOF')) + 1, args.lastIndexOf('\nARGEOF')).replace(/\$\{[a-z_]+\}/g, '');
  const py = `import argparse, json, sys\nparser = argparse.ArgumentParser()\n${parser}\nprint(json.dumps(vars(parser.parse_args(sys.argv[1:]))))`;
  const parse = (...argv: string[]) => spawnSync('python3', ['-I', '-c', py, ...argv], { encoding: 'utf8' });
  const ok = parse('graphs', '--release', '12.4.16', '--runtime', 'kubernetes', '-i', '-a', '-l');
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout), { PROJECT_NAME: 'graphs', RELEASE: '12.4.16', RUNTIME: 'kubernetes', install: true, add_users: true, launch: true });
  assert.deepStrictEqual([JSON.parse(parse('graphs').stdout).RUNTIME, JSON.parse(parse('graphs').stdout).RELEASE], ['_none_', '13.3.2']);
  assert.notStrictEqual(parse('graphs', '--runtime', 'lando').status, 0, 'a runtime it is not proven on');
  assert.notStrictEqual(parse('graphs', '--release', '11.6.0').status, 0, 'a release it does not run');
  assert.match(read('scripts/functions/fun-grafana.sh'), /^readonly GRAFANA_RUNTIMES='ddev docker podman kubernetes';$/m);
  assert.match(read('scripts/functions/fun-grafana.sh'), /^readonly GRAFANA_RELEASES='13\.3\.2 12\.4\.16';$/m);
});

test('the first feature names no product or platform in the words of a step, and deletes what it makes', () => {
  const feature = read('testing/site.feature');
  const steps = feature.split('\n').filter((l) => /^\s*(Given|When|Then|And|But) /.test(l));
  assert.ok(steps.length >= 12);
  for (const s of steps) assert.doesNotMatch(s.replace(/"[^"]*"/g, '""'), /grafana|drupal|wordpress|joomla|python|node/i, s);
  const made = feature.indexOf('make the dashboard "Webship test first"');
  assert.ok(made > 0 && feature.indexOf(`delete the observability platform's dashboard "Webship test first"`, made) > made, 'the dashboard it makes is deleted again');
  assert.match(feature, /"uid": "webship-test-first"/, 'under a uid of its own');
});
