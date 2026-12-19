// SPDX-License-Identifier: GPL-2.0-or-later
//
// ShadowShift panel indicator: shows Tor status and requests a new circuit
// over the Tor ControlPort.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {TorControlClient, isCancelledError} from './lib/torControl.js';

const MAX_ERROR_LENGTH = 90;
const MIN_AUTO_ROTATE_MINUTES = 1;
// Tor answers every SIGNAL NEWNYM with 250 OK but delays requests that come
// less than ten seconds apart, so the menu item rests for that long.
const NEWNYM_COOLDOWN_SECONDS = 10;

const ShadowShiftIndicator = GObject.registerClass(
class ShadowShiftIndicator extends PanelMenu.Button {
    _init(extension, {onSubtitleChanged} = {}) {
        super._init(0.0, 'ShadowShift', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._onSubtitleChanged = onSubtitleChanged ?? (() => {});
        this._cancellable = null;
        this._busy = false;
        this._destroyed = false;
        this._stateClass = null;
        this._lastKnownStatus = null;
        this._lastRotatedAt = null;
        this._cooldownId = 0;

        this._icon = new St.Icon({
            icon_name: 'network-vpn-symbolic',
            style_class: 'system-status-icon shadowshift-icon',
        });
        this.add_child(this._icon);

        this._statusItem = new PopupMenu.PopupMenuItem('Checking Tor…', {reactive: false});
        this.menu.addMenuItem(this._statusItem);

        this._detailItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._detailItem.visible = false;
        this.menu.addMenuItem(this._detailItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._rotateItem = new PopupMenu.PopupMenuItem('New identity');
        this._rotateItem.connect('activate', () => this.rotateIdentity());
        this.menu.addMenuItem(this._rotateItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem('Settings');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(prefsItem);

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this.refreshStatus();
        });
    }

    _client() {
        return new TorControlClient({
            host: this._settings.get_string('control-host'),
            port: this._settings.get_int('control-port'),
            cookiePath: this._settings.get_string('cookie-path'),
        });
    }

    async refreshStatus() {
        if (this._destroyed || this._busy)
            return;

        if (!this._lastKnownStatus) {
            this._setStatus('Checking Tor…');
            this._onSubtitleChanged('Checking…');
        }

        await this._run(async () => {
            const status = await this._client().query(this._cancellable);
            this._applyStatus(status);
        });
    }

    async rotateIdentity({silent = false} = {}) {
        if (this._destroyed || this._busy || this._cooldownId)
            return;

        if (!silent) {
            this._rotateItem.label.text = 'Requesting new identity…';
            this._setStatus('Requesting new identity…');
            this._onSubtitleChanged('Rotating…');
        }

        try {
            await this._run(async () => {
                const client = this._client();
                await client.newIdentity(this._cancellable);
                this._lastRotatedAt = GLib.DateTime.new_now_local();
                this._startCooldown();
                const status = await client.query(this._cancellable);
                this._applyStatus(status);
            });
        } finally {
            if (!this._destroyed)
                this._rotateItem.label.text = 'New identity';
        }
    }

    async _run(operation) {
        this._busy = true;
        this._rotateItem.setSensitive(false);
        this._cancellable = new Gio.Cancellable();
        try {
            await operation();
        } catch (error) {
            if (this._destroyed || this._cancellable?.is_cancelled() ||
                isCancelledError(error))
                return;
            this._applyError(error);
        } finally {
            this._busy = false;
            this._cancellable = null;
            if (!this._destroyed)
                this._rotateItem.setSensitive(!this._cooldownId);
        }
    }

    _startCooldown() {
        this._cooldownId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, NEWNYM_COOLDOWN_SECONDS, () => {
                this._cooldownId = 0;
                if (!this._busy)
                    this._rotateItem.setSensitive(true);
                return GLib.SOURCE_REMOVE;
            });
    }

    _applyStatus(status) {
        this._lastKnownStatus = status;
        const established = status.circuitEstablished;
        const rotatedAt = this._lastRotatedAt?.format('%H:%M');

        this._setState(established ? 'ok' : 'warn');
        this._setStatus(
            `Tor ${status.version}${established ? '' : ' · no circuit yet'}`,
            `${_formatBytes(status.bytesRead)} read · ` +
                `${_formatBytes(status.bytesWritten)} written` +
                (rotatedAt ? ` · rotated ${rotatedAt}` : ''));
        this._onSubtitleChanged(
            rotatedAt ? `Rotated ${rotatedAt}`
                : established ? 'Tor connected' : 'No circuit');
    }

    _applyError(error) {
        this._lastKnownStatus = null;
        this._lastRotatedAt = null;
        this._setState('error');
        const message = error?.message ?? String(error);
        this._setStatus('Tor control unavailable', _truncate(message, MAX_ERROR_LENGTH));
        this._onSubtitleChanged('Tor unavailable');
    }

    _setStatus(text, detail = '') {
        this._statusItem.label.text = text;
        this._detailItem.visible = detail.length > 0;
        this._detailItem.label.text = detail;
    }

    _setState(state) {
        if (this._stateClass) {
            this._icon.remove_style_class_name(this._stateClass);
            this._stateClass = null;
        }
        if (state) {
            this._stateClass = `shadowshift-state-${state}`;
            this._icon.add_style_class_name(this._stateClass);
        }
    }

    destroy() {
        this._destroyed = true;
        if (this._cooldownId) {
            GLib.source_remove(this._cooldownId);
            this._cooldownId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
        super.destroy();
    }
});

function _formatBytes(value) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0)
        return `0 ${units[0]}`;

    let unit = 0;
    while (amount >= 1024 && unit < units.length - 1) {
        amount /= 1024;
        unit++;
    }
    return `${amount.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function _truncate(text, maxLength) {
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export default class ShadowShiftExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this._indicator = new ShadowShiftIndicator(this, {
            onSubtitleChanged: subtitle => {
                if (this._qsToggle)
                    this._qsToggle.subtitle = subtitle;
            },
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

        this._qsToggle = new QuickSettings.QuickMenuToggle({
            title: 'ShadowShift',
            subtitle: 'Checking…',
            iconName: 'view-refresh-symbolic',
            toggleMode: false,
            menuEnabled: false,
        });
        this._qsToggle.connect('clicked', () => this._indicator?.rotateIdentity());

        this._qsIndicator = new QuickSettings.SystemIndicator();
        this._qsIndicator.quickSettingsItems.push(this._qsToggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._qsIndicator);

        this._settingsIds = [
            this._settings.connect('changed::auto-rotate', () => this._syncAutoRotate()),
            this._settings.connect('changed::rotate-interval', () => this._syncAutoRotate()),
        ];
        this._autoRotateId = null;
        this._syncAutoRotate();

        this._indicator.refreshStatus();
    }

    disable() {
        if (this._autoRotateId) {
            GLib.source_remove(this._autoRotateId);
            this._autoRotateId = null;
        }
        for (const id of this._settingsIds ?? [])
            this._settings.disconnect(id);
        this._settingsIds = [];

        if (this._qsIndicator)
            this._disableQuickSettings();

        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }

    // Hand the indicator back to the Quick Settings menu (when the shell offers
    // that API) before destroying the widgets, so nothing later touches a
    // disposed actor.
    _disableQuickSettings() {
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

    _syncAutoRotate() {
        if (this._autoRotateId) {
            GLib.source_remove(this._autoRotateId);
            this._autoRotateId = null;
        }
        if (!this._settings.get_boolean('auto-rotate'))
            return;

        const minutes = Math.max(
            MIN_AUTO_ROTATE_MINUTES, this._settings.get_int('rotate-interval'));
        this._autoRotateId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, minutes * 60, () => {
                this._indicator?.rotateIdentity({silent: true});
                return GLib.SOURCE_CONTINUE;
            });
    }
}
