// SPDX-License-Identifier: GPL-2.0-or-later
//
// Preferences for the TraceZero extension (GTK4 + libadwaita).

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {CancelledError, findBinary, isCancelled} from './lib/tracezero.js';

const PACKAGE_NAME = 'tracezero-cli';
const PIPX_HINT = 'pipx is needed on this system: install it with sudo apt install pipx ' +
    '(Fedora: sudo dnf install pipx), then press Install again.';

export default class TraceZeroPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        // Keep the GSettings object alive for the lifetime of the window.
        window._settings = settings;

        const cancellable = new Gio.Cancellable();
        window.connect('close-request', () => {
            cancellable.cancel();
            return false;
        });

        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const scanGroup = new Adw.PreferencesGroup({
            title: 'Scanning',
            description: 'Applied to every scan started from the panel or Quick Settings.',
        });
        page.add(scanGroup);

        const profileRow = new Adw.EntryRow({
            title: 'Profile',
            text: settings.get_string('profile'),
        });
        profileRow.set_tooltip_text('Profile name passed to tracezero scan --profile');
        settings.bind('profile', profileRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        scanGroup.add(profileRow);

        const timeoutRow = new Adw.SpinRow({
            title: 'Scan timeout',
            subtitle: 'Seconds to wait before cancelling a scan',
            adjustment: new Gtk.Adjustment({
                lower: 30,
                upper: 1800,
                step_increment: 30,
                page_increment: 60,
                value: settings.get_int('scan-timeout'),
            }),
        });
        settings.bind('scan-timeout', timeoutRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        scanGroup.add(timeoutRow);

        const persistRow = new Adw.SwitchRow({
            title: 'Save scans to TraceZero history',
            subtitle: 'Passes --persist so TraceZero stores each session in its local history',
        });
        settings.bind('persist', persistRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        scanGroup.add(persistRow);

        const cliGroup = new Adw.PreferencesGroup({
            title: 'TraceZero CLI',
            description: 'The extension runs the tracezero command from the tracezero-cli package. ' +
                'Leave the path empty to find it in PATH, ~/.local/bin and pipx virtualenvs.',
        });
        page.add(cliGroup);

        const binaryRow = new Adw.EntryRow({
            title: 'Executable path',
            text: settings.get_string('binary-path'),
        });
        binaryRow.set_tooltip_text('Absolute path to the tracezero executable');
        settings.bind('binary-path', binaryRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        cliGroup.add(binaryRow);

        const statusRow = new Adw.ActionRow({title: 'Detected executable'});
        cliGroup.add(statusRow);

        const updateStatus = () => {
            const binary = findBinary(binaryRow.text.trim());
            statusRow.set_subtitle(binary ?? 'Not found');
        };
        updateStatus();
        binaryRow.connect('notify::text', updateStatus);

        const installRow = new Adw.ActionRow({
            title: 'Install tracezero-cli',
            subtitle: 'Runs pipx install tracezero-cli, or pip --user if pipx is unavailable',
        });
        const installButton = new Gtk.Button({
            label: 'Install',
            valign: Gtk.Align.CENTER,
        });
        installButton.add_css_class('suggested-action');
        installRow.add_suffix(installButton);
        cliGroup.add(installRow);

        installButton.connect('clicked', async () => {
            installButton.set_sensitive(false);
            installRow.set_subtitle('Installing tracezero-cli…');
            try {
                const message = await this._install(cancellable);
                if (cancellable.is_cancelled())
                    return;
                installRow.set_subtitle(message);
                updateStatus();
            } catch (error) {
                if (cancellable.is_cancelled() || isCancelled(error))
                    return;
                installRow.set_subtitle(`Installation failed: ${error.message ?? error}`);
            } finally {
                if (!cancellable.is_cancelled())
                    installButton.set_sensitive(true);
            }
        });
    }

    async _install(cancellable) {
        const pipx = GLib.find_program_in_path('pipx');
        const argv = pipx
            ? [pipx, 'install', PACKAGE_NAME]
            : ['python3', '-m', 'pip', 'install', '--user', PACKAGE_NAME];

        const proc = Gio.Subprocess.new(
            argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);

        const cancelId = cancellable.connect(() => proc.force_exit());
        try {
            const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);
            if (cancellable.is_cancelled())
                throw new CancelledError();
            if (!proc.get_if_exited() || proc.get_exit_status() !== 0) {
                // Debian 12+, Ubuntu 23.04+ and derivatives refuse pip --user
                // (PEP 668), and pip itself is often not installed.
                if (!pipx && /externally-managed-environment|No module named pip/.test(`${stdout}${stderr}`))
                    throw new Error(PIPX_HINT);
                const detail = _lastLine(stderr) || _lastLine(stdout) || 'Unknown error';
                throw new Error(detail);
            }
            return 'Installed. Open a new session if the command is not detected yet.';
        } finally {
            cancellable.disconnect(cancelId);
        }
    }
}

function _lastLine(text) {
    const lines = (text ?? '')
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);
    const line = lines[lines.length - 1] ?? '';
    return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
