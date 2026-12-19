// SPDX-License-Identifier: GPL-2.0-or-later
//
// Preferences for the ShadowShift extension (GTK4 + libadwaita).

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {TorControlClient, isCancelledError} from './lib/torControl.js';

export default class ShadowShiftPreferences extends ExtensionPreferences {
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

        const connectionGroup = new Adw.PreferencesGroup({
            title: 'Tor control connection',
            description: 'ShadowShift talks to Tor directly and never needs root. A stock Debian or ' +
                'Ubuntu tor package works as is: add your user to the debian-tor group ' +
                '(sudo usermod -aG debian-tor $USER), then log out and back in. Elsewhere, enable ' +
                'ControlPort 9051 and CookieAuthentication 1 in torrc.',
        });
        page.add(connectionGroup);

        const hostRow = new Adw.EntryRow({
            title: 'Control host',
            text: settings.get_string('control-host'),
        });
        settings.bind('control-host', hostRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        hostRow.set_tooltip_text(
            'Host name or address of the ControlPort, or unix:/path for a ControlSocket. ' +
            'When a local port is closed, /run/tor/control is tried.');
        connectionGroup.add(hostRow);

        const portRow = new Adw.SpinRow({
            title: 'Control port',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 65535,
                step_increment: 1,
                page_increment: 100,
                value: settings.get_int('control-port'),
            }),
        });
        settings.bind('control-port', portRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        connectionGroup.add(portRow);

        const cookieRow = new Adw.EntryRow({
            title: 'Control cookie path',
            text: settings.get_string('cookie-path'),
        });
        cookieRow.set_tooltip_text(
            'Leave empty to use the cookie path Tor reports, falling back to ' +
            '/run/tor/control.authcookie and /var/lib/tor/control_auth_cookie');
        settings.bind('cookie-path', cookieRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        connectionGroup.add(cookieRow);

        const testRow = new Adw.ActionRow({
            title: 'Test connection',
            subtitle: 'Not tested yet',
        });
        const testButton = new Gtk.Button({
            label: 'Test',
            valign: Gtk.Align.CENTER,
        });
        testRow.add_suffix(testButton);
        connectionGroup.add(testRow);

        testButton.connect('clicked', async () => {
            testButton.set_sensitive(false);
            testRow.set_subtitle('Connecting…');
            try {
                const client = new TorControlClient({
                    host: settings.get_string('control-host'),
                    port: settings.get_int('control-port'),
                    cookiePath: settings.get_string('cookie-path'),
                });
                const status = await client.query(cancellable);
                if (cancellable.is_cancelled())
                    return;
                testRow.set_subtitle(
                    `Tor ${status.version} · ` +
                    (status.circuitEstablished
                        ? 'circuit established'
                        : 'no circuit established') +
                    ` · via ${status.endpoint}`);
            } catch (error) {
                if (cancellable.is_cancelled() || isCancelledError(error))
                    return;
                testRow.set_subtitle(`Failed: ${error.message ?? error}`);
            } finally {
                if (!cancellable.is_cancelled())
                    testButton.set_sensitive(true);
            }
        });

        const rotationGroup = new Adw.PreferencesGroup({
            title: 'New identity',
            description: 'Requests a fresh Tor circuit with SIGNAL NEWNYM while the extension is ' +
                'enabled in your session. Tor rate-limits NEWNYM requests, so keep the interval sensible.',
        });
        page.add(rotationGroup);

        const autoRow = new Adw.SwitchRow({
            title: 'Rotate automatically',
            subtitle: 'Request a new identity on a fixed timer',
        });
        settings.bind('auto-rotate', autoRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        rotationGroup.add(autoRow);

        const intervalRow = new Adw.SpinRow({
            title: 'Interval',
            subtitle: 'Minutes between automatic rotations',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 1440,
                step_increment: 1,
                page_increment: 10,
                value: settings.get_int('rotate-interval'),
            }),
        });
        settings.bind('rotate-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        intervalRow.set_sensitive(settings.get_boolean('auto-rotate'));
        autoRow.connect('notify::active', () => {
            intervalRow.set_sensitive(autoRow.active);
        });
        rotationGroup.add(intervalRow);
    }
}
