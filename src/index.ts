/**
 * Grafana for Webship Workspace: a plugin for Grafana, the open-source observability platform.
 *
 * What the package carries is placed by the installer from the manifest: the builder in the sites folders, its
 * functions, argparse and machine files (the app's compose service on DDEV, the script its database is copied and
 * checked with, a first feature) under core/scripts/plugins/grafana/, its settings template in core/config/, its AI
 * items (ai/) in the AI folders. The builder runs Grafana from its official image, pinned by digest (13.3.2, or 12.4.16
 * with --release), in a container of its own, its data in the project's data/ folder and its provisioning in its
 * provisioning/ folder, as the project's user, with the image's own start. Its first start makes its database and its
 * admin; the builder gives the admin the workspace's password through Grafana's own command line, and provisions the
 * TestData data source, analytics and the preinstalled plugins as the plugin's settings say. The app's database is the
 * plugin's to copy and put back (the core's database hook), in a short-lived container of Python's official image,
 * since Grafana's image has no SQLite tool. The step pack (@webship-js/grafana-steps) goes into the testing setup of
 * such an app with the core's `cmd-tools-testing.sh <project>`. The dashboard needs nothing drawn for it: the builder is
 * in the Build list because it is a cmd-*-project.sh, the row menus are the core's, the AI items are listed like any
 * other. What register() adds is what the assistant is told.
 *
 * Everything the dashboard is asked for goes through `api`; this package requires nothing from the dashboard's own
 * files, so it can be installed from npm and removed without a trace.
 */

import type { PluginApi } from '@webship.co/workspace-plugin-api';

/** The plugin's name, as the installer and the manifest know it. */
export const PLUGIN = 'grafana';

/** The name its functions and its claim on a project carry: grafana_*. */
export const PLATFORM = 'grafana';

/** The commands the installer places in every sites folder. */
export const COMMANDS = ['cmd-grafana-project.sh'];

/** The agents the installer places in the AI Agents folder. */
export const AGENTS = ['grafana-app-builder', 'grafana-tester'];

/** The skill the installer places in the AI Skills folder (a folder each, with its SKILL.md). */
export const SKILLS = ['grafana-scenarios'];

/** The slash command the installer places in the AI Commands folder. */
export const AI_COMMANDS = ['grafana-test'];

/** The prompts the installer places in the AI Prompts folder: whole launch commands for a new session. */
export const PROMPTS = ['grafana-build-and-test', 'grafana-scenarios-for-an-app'];

/** What the assistant is told about Grafana in this workspace. */
export function assistantContext(): string {
  return [
    'Grafana (a plugin, @webship.co/workspace-grafana): its builder runs Grafana, the open-source observability platform,',
    'from its official image in a container of its own, with `bash cmd-grafana-project.sh <name> --install --add-users` from a sites folder',
    '(dev, test, sandboxes, demos): Grafana 13.3.2 pinned by digest (`--release 12.4.16` for the last of 12.x), at https://<name>.ddev.site.',
    'The app runs as the project\'s user with the image\'s own start; its data (its SQLite database, grafana.db) is in the project\'s <name>/data/ folder,',
    'its provisioning in <name>/provisioning/: the TestData data source, the default one, unless core/config/plugin.grafana.settings.yml says testdata "off".',
    'Analytics, the update checks and the news feed are off, and so are the preinstalled plugins\' downloads (the drilldown apps and the advisor), unless the',
    'settings say "on". --add-users gives its admin "admin" the workspace\'s password (never printed) through Grafana\'s own command line.',
    'The row\'s Backup archives the project; beside the archive the plugin writes a consistent copy of its database (<archive>-db.db.gz: VACUUM INTO while',
    'it runs, checked), which a Restore puts back over the archive\'s grafana.db with the app stopped, after checking it (never a database of a newer',
    'Grafana). The copy is made in a short-lived container of Python\'s official image, removed after each run, since Grafana\'s image has no SQLite tool.',
    '`--runtime docker`, `podman` or `kubernetes` builds it on Docker Compose, Podman or a Kubernetes cluster instead of DDEV, at the address that runtime',
    'gives (the build prints it).',
    '`bash cmd-tools-testing.sh <name>` sets up webship-js with the step pack @webship-js/grafana-steps on such an app: its steps sign in to "the',
    'observability platform", open dashboards and read their panels and tables, set the time range and variables, add and test data sources, run',
    'queries in Explore, make alert rules from JSON and wait for their state, and call the app\'s HTTP API, waiting on the app itself, never for a fixed time.',
    `For building or fixing a Grafana app (its container, its data, its provisioning, its database, its admin), hand over to the agent \`${AGENTS[0]}\`; for testing one, to \`${AGENTS[1]}\`.`,
    `The plugin also places the skill ${SKILLS.map((a) => `\`${a}\``).join(', ')} (the step pack's phrases) in ai-skills/,`,
    `the command ${AI_COMMANDS.map((a) => `\`/${a} <app>\``).join(', ')} in ai-commands/ and the prompts ${PROMPTS.map((a) => `\`${a}\``).join(' and ')} in ai-prompts/.`,
    'Never run Grafana\'s own tools, node, npm or sqlite3 on the host for a project: the builder runs what it needs in containers.',
  ].join(' ');
}

export function register(api: PluginApi): void {
  api.addAssistantContext(assistantContext);
}
