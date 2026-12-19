// SPDX-License-Identifier: GPL-2.0-or-later
//
// TraceZero panel indicator: runs `tracezero scan` and shows the report.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {CancelledError, CliError, SEVERITIES, findBinary, parseReport, runCli} from './lib/tracezero.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');

const MAX_SUMMARY_LENGTH = 64;
const MAX_ERROR_LENGTH = 90;

const SUBTITLES = {
    info: 'No leaks detected',
    low: 'Low-risk findings',
    medium: 'Medium-risk findings',
    high: 'High-risk findings',
    critical: 'Critical leaks found',
};

const COLORED_SEVERITIES = ['medium', 'high', 'critical'];

const TraceZeroIndicator = GObject.registerClass(
class TraceZeroIndicator extends PanelMenu.Button {
    _init(extension, {onSubtitleChanged} = {}) {
        super._init(0.0, 'TraceZero', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._onSubtitleChanged = onSubtitleChanged ?? (() => {});
        this._cancellable = null;
        this._scanning = false;
        this._destroyed = false;
        this._stateClass = null;
        this._binaryMissing = false;

        this._icon = new St.Icon({
            icon_name: 'security-high-symbolic',
            style_class: 'system-status-icon tracezero-icon',
        });
        this.add_child(this._icon);

        this._statusItem = new PopupMenu.PopupMenuItem('No scan yet', {reactive: false});
        this.menu.addMenuItem(this._statusItem);

        this._detailItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._detailItem.visible = false;
        this.menu.addMenuItem(this._detailItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._scanItem = new PopupMenu.PopupMenuItem('Run scan');
        this._scanItem.connect('activate', () => this.runScan());
        this.menu.addMenuItem(this._scanItem);

        this._resultsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._resultsSection);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem('Settings');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(prefsItem);

        // Pick up a CLI that was installed or configured after the shell
        // started, instead of waiting for the next scan attempt.
        this._binaryPathId = this._settings.connect('changed::binary-path',
            () => this._syncBinary());
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen && this._binaryMissing)
                this._syncBinary();
        });

        this._syncBinary();
    }

    _syncBinary() {
        if (this._scanning || this._destroyed)
            return;

        if (!findBinary(this._settings.get_string('binary-path'))) {
            this._showMissingBinary();
        } else if (this._binaryMissing) {
            this._binaryMissing = false;
            this._setState(null);
            this._setStatus('No scan yet');
            this._onSubtitleChanged('No scan yet');
        }
    }

    async runScan() {
        if (this._scanning || this._destroyed)
            return;

        const binary = findBinary(this._settings.get_string('binary-path'));
        if (!binary) {
            this._showMissingBinary();
            return;
        }

        const profile = this._settings.get_string('profile').trim() || 'default';
        const persist = this._settings.get_boolean('persist');
        const timeoutSeconds = this._settings.get_int('scan-timeout');

        this._scanning = true;
        this._scanItem.setSensitive(false);
        this._scanItem.label.text = 'Scanning…';
        this._clearResults();
        this._setState('idle');
        this._setStatus(`Scanning profile “${profile}”…`);
        this._onSubtitleChanged('Scanning…');

        this._cancellable = new Gio.Cancellable();
        let reportPath = null;

        try {
            const [fd, path] = GLib.file_open_tmp('tracezero-XXXXXX.json');
            GLib.close(fd);
            reportPath = path;

            await runCli(binary, [
                'scan',
                '--profile', profile,
                persist ? '--persist' : '--no-persist',
                '--no-compare',
                '--out', path,
            ], {timeoutSeconds, cancellable: this._cancellable});

            const file = Gio.File.new_for_path(path);
            const contents = await file.load_contents_async(this._cancellable);
            this._applyReport(parseReport(this._decodeText(contents)));
        } catch (error) {
            if (this._destroyed || this._cancellable?.is_cancelled() ||
                error instanceof CancelledError)
                return;
            this._showError(error instanceof CliError
                ? error.message
                : `Could not run tracezero: ${error.message ?? error}`);
        } finally {
            if (reportPath)
                this._removeTempFile(reportPath);
            this._scanning = false;
            if (!this._destroyed) {
                this._scanItem.setSensitive(true);
                this._scanItem.label.text = 'Run scan';
            }
            this._cancellable = null;
        }
    }

    _applyReport(report) {
        this._setState(report.worstSeverity);
        this._clearResults();

        const when = _formatTimestamp(report.startedAt);
        this._setStatus(
            `${when ? `Last scan ${when}` : 'Last scan'} · profile ${report.profile}`,
            {detail: report.exitIp
                ? `Exit IP ${report.exitIp}${report.country ? ` (${report.country})` : ''}`
                : ''});

        for (const result of report.results) {
            const label = `${result.name} — ${result.severity}${result.ok ? '' : ' (probe failed)'}`;
            const text = result.summary
                ? `${label}: ${_truncate(result.summary, MAX_SUMMARY_LENGTH)}`
                : label;
            const item = new PopupMenu.PopupMenuItem(text, {reactive: false});
            if (COLORED_SEVERITIES.includes(result.severity))
                item.label.add_style_class_name(`tracezero-severity-${result.severity}`);
            this._resultsSection.addMenuItem(item);
        }

        this._onSubtitleChanged(SUBTITLES[report.worstSeverity]);
    }

    _showMissingBinary() {
        this._binaryMissing = true;
        this._clearResults();
        this._setState('error');
        this._setStatus('tracezero CLI not found', {
            detail: 'Open Settings to set its path or install tracezero-cli',
        });
        this._onSubtitleChanged('CLI not found');
    }

    _showError(message) {
        this._clearResults();
        this._setState('error');
        this._setStatus('Scan failed', {detail: _truncate(message, MAX_ERROR_LENGTH)});
        this._onSubtitleChanged('Scan failed');
    }

    _setStatus(text, {detail = ''} = {}) {
        this._statusItem.label.text = text;
        this._detailItem.visible = detail.length > 0;
        this._detailItem.label.text = detail;
    }

    _setState(state) {
        if (this._stateClass) {
            this._icon.remove_style_class_name(this._stateClass);
            this._stateClass = null;
        }
        if (state && [...SEVERITIES, 'error'].includes(state)) {
            this._stateClass = `tracezero-state-${state}`;
            this._icon.add_style_class_name(this._stateClass);
        }
    }

    _clearResults() {
        this._resultsSection.removeAll();
    }

    // load_contents_async resolves to bytes or a string depending on which
    // promisification of the Gio prototype is active.
    _decodeText(result) {
        let value = Array.isArray(result) ? result[0] : result;
        if (value instanceof GLib.Bytes)
            value = value.get_data();
        return typeof value === 'string' ? value : new TextDecoder().decode(value);
    }

    _removeTempFile(path) {
        const file = Gio.File.new_for_path(path);
        file.delete_async(GLib.PRIORITY_DEFAULT, null, (source, result) => {
            try {
                source.delete_finish(result);
            } catch {
                // Best effort: the report is a temporary file.
            }
        });
    }

    destroy() {
        this._destroyed = true;
        this._settings.disconnect(this._binaryPathId);
        this._cancellable?.cancel();
        this._cancellable = null;
        super.destroy();
    }
});

function _formatTimestamp(value) {
    if (!value)
        return null;

    const text = String(value);
    const dateTime = GLib.DateTime.new_from_iso8601(text, null);
    if (dateTime)
        return dateTime.to_local().format('%H:%M');

    const match = /T(\d{2}:\d{2})/.exec(text);
    return match ? match[1] : null;
}

function _truncate(text, maxLength) {
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export default class TraceZeroExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        // Create the tile first: the indicator reports its initial state (for
        // example "CLI not found") from its constructor.
        this._qsToggle = new QuickSettings.QuickMenuToggle({
            title: 'TraceZero',
            subtitle: 'No scan yet',
            iconName: 'security-high-symbolic',
            toggleMode: false,
            menuEnabled: false,
        });
        this._qsToggle.connect('clicked', () => this._indicator?.runScan());

        this._indicator = new TraceZeroIndicator(this, {
            onSubtitleChanged: subtitle => {
                if (this._qsToggle)
                    this._qsToggle.subtitle = subtitle;
            },
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

        this._qsIndicator = new QuickSettings.SystemIndicator();
        this._qsIndicator.quickSettingsItems.push(this._qsToggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._qsIndicator);
    }

    disable() {
        this._disableQuickSettings();

        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }

    // Hand the indicator back to the Quick Settings menu (when the shell offers
    // that API) before destroying the widgets, so nothing later touches a
    // disposed actor.
    _disableQuickSettings() {
        if (!this._qsIndicator)
            return;

        Main.panel.statusArea.quickSettings?.removeExternalIndicator?.(this._qsIndicator);
        const items = this._qsIndicator.quickSettingsItems ?? [];
        this._qsIndicator.quickSettingsItems = [];
        for (const item of items) {
            item.get_parent()?.remove_child(item);
            item.destroy();
        }
        this._qsIndicator.destroy();
        this._qsIndicator = null;
        this._qsToggle = null;
    }
}
