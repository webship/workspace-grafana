#!/usr/bin/env python3
"""The database of a Grafana app, copied and checked by the Grafana builder of the Webship Workspace.

Grafana's image has no SQLite tool of its own, so this runs in a short-lived container of Python's official image
(pinned by digest; its sqlite3 module), on the machine's container tool, with the project's data/ folder mounted at
/data, as the project's user, without a network; the container is removed after each run.

    python3 -I grafana-db.py copy <database> <copy> <release>
        A consistent copy of the database while the app runs: VACUUM INTO, which reads it in one transaction
        (Grafana's SQLite is in rollback-journal mode: a write of the app waits the moment the copy reads, and the copy
        waits for a write in progress). Grafana's database does not say which Grafana wrote it, so the copy carries
        the app's release in its header (SQLite's user_version, which Grafana leaves at 0). Then the copy is checked
        as below, and what it holds is printed.

    python3 -I grafana-db.py check <file> <release>
        Is <file> a whole Grafana database (integrity_check, Grafana's tables), and not one of a newer Grafana than
        the app's <release> (by the release its copy carries)? Prints what it holds; exits 1 when it is not one to put
        back. A database that carries no release (not a copy of the plugin's) is taken as it is: Grafana migrates an
        older one as it starts. Once checked, the mark is taken off, so the app gets its database as Grafana keeps it.
"""

import os
import re
import sqlite3
import sys

# The tables every Grafana database has, on 12.4 and 13.3 alike.
TABLES = ('dashboard', 'data_source', 'user', 'org', 'migration_log', 'alert_rule')


def fail(message):
    print(message, file=sys.stderr)
    sys.exit(1)


def release_code(release):
    """13.3.2 as 130302: the mark a copy carries."""
    m = re.match(r'^(\d+)\.(\d+)\.(\d+)$', release or '')
    if not m:
        fail('%s is not a release of Grafana (major.minor.patch).' % release)
    major, minor, patch = (int(x) for x in m.groups())
    return major * 10000 + minor * 100 + patch


def release_of(code):
    return '%d.%d.%d' % (code // 10000, code // 100 % 100, code % 100)


def connect(path, writable=False):
    if not os.path.isfile(path):
        fail('There is no database at %s.' % path)
    # Read-only unless the mark is to be written; waiting up to 30 s for a write of the app in progress.
    return sqlite3.connect('file:%s?mode=%s' % (path, 'rw' if writable else 'ro'), uri=True, timeout=30)


def describe(path):
    db = connect(path)
    try:
        verdict = '; '.join(row[0] for row in db.execute('PRAGMA integrity_check'))
        if verdict != 'ok':
            fail('The database is not whole: %s' % verdict[:300])
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        missing = [t for t in TABLES if t not in tables]
        if missing:
            fail('It is not a database of Grafana: it has no table %s.' % ', '.join(missing))
        count = lambda table, where='': db.execute('SELECT count(*) FROM %s %s' % (table, where)).fetchone()[0]
        # Grafana 12 and 13 keep their dashboards in their unified storage (the table resource), the older ones in
        # the table dashboard; a database in between has them in both.
        dashboards = count('dashboard', 'WHERE is_folder = 0')
        if 'resource' in tables:
            dashboards = max(dashboards, count('resource', "WHERE \"group\" = 'dashboard.grafana.app' AND resource = 'dashboards'"))
        plural = lambda n, word: '%d %s%s' % (n, word, '' if n == 1 else 's')
        mark = db.execute('PRAGMA user_version').fetchone()[0]
        holds = '%s, %s, %s, %s' % (plural(dashboards, 'dashboard'), plural(count('data_source'), 'data source'),
                                    plural(count('alert_rule'), 'alert rule'), plural(count('user'), 'account'))
        return mark, holds
    finally:
        db.close()


def set_mark(path, code):
    db = connect(path, writable=True)
    try:
        db.execute('PRAGMA user_version = %d' % code)
        db.commit()
    finally:
        db.close()


def copy(source, target, release):
    code = release_code(release)
    if os.path.exists(target):
        fail('%s is there already.' % target)
    db = connect(source)
    try:
        db.execute('VACUUM INTO ?', (target,))
    finally:
        db.close()
    set_mark(target, code)
    mark, holds = describe(target)
    print('a database of Grafana %s: %s' % (release_of(mark), holds))


def check(path, release):
    code = release_code(release)
    mark, holds = describe(path)
    if mark > code:
        fail('It is a copy of Grafana %s, newer than this app\'s %s: an app takes a copy of its own release or an older one.'
             % (release_of(mark), release))
    if mark:
        set_mark(path, 0)
        print('a database of Grafana %s: %s' % (release_of(mark), holds))
    else:
        print('a database of Grafana (no release marked on it): %s' % holds)


def main(argv):
    if len(argv) >= 4 and argv[0] == 'copy':
        copy(argv[1], argv[2], argv[3])
    elif len(argv) >= 3 and argv[0] == 'check':
        check(argv[1], argv[2])
    else:
        fail('Usage: grafana-db.py copy <database> <copy> <release> | check <file> <release>')


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except sqlite3.Error as e:
        fail('It is not a database SQLite reads: %s.' % e)
