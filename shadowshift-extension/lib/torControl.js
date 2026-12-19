// SPDX-License-Identifier: GPL-2.0-or-later
//
// Minimal Tor ControlPort client. Speaks the control protocol directly over a
// TCP or Unix socket with cookie authentication so the extension never spawns
// privileged subprocesses or depends on systemd or a helper daemon.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.SocketClient.prototype, 'connect_to_host_async', 'connect_to_host_finish');
Gio._promisify(Gio.SocketClient.prototype, 'connect_async', 'connect_finish');
Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish_utf8');
Gio._promisify(Gio.OutputStream.prototype, 'write_bytes_async', 'write_bytes_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');

// Debian and Ubuntu start Tor with this ControlSocket (group debian-tor) but
// leave ControlPort disabled, so it is tried when the TCP port is closed.
export const DEFAULT_CONTROL_SOCKETS = [
    '/run/tor/control',
    '/var/run/tor/control',
];

// PROTOCOLINFO normally reports the cookie location; these are fallbacks.
// control_auth_cookie in the DataDirectory is Tor's built-in default.
export const DEFAULT_COOKIE_PATHS = [
    '/run/tor/control.authcookie',
    '/var/run/tor/control.authcookie',
    '/var/lib/tor/control_auth_cookie',
];

const CONNECT_TIMEOUT_SECONDS = 5;
const MAX_REPLY_LINES = 256;
const COOKIE_MIN_LENGTH = 16;
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const GROUP_HINT = 'On Debian and Ubuntu add your user to the debian-tor group ' +
    '(sudo usermod -aG debian-tor $USER), log out and back in, then retry.';

export class TorControlError extends Error {
    constructor(message, code = null) {
        super(message);
        this.name = 'TorControlError';
        this.code = code;
    }
}

export class CancelledError extends Error {
    constructor() {
        super('Operation cancelled');
        this.name = 'CancelledError';
    }
}

export function isCancelledError(error) {
    return error instanceof CancelledError ||
        (error instanceof GLib.Error &&
         error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}

// One request/response conversation on an open control connection.
class TorSession {
    constructor(connection) {
        this._connection = connection;
        this._output = connection.get_output_stream();
        this._input = new Gio.DataInputStream({
            base_stream: connection.get_input_stream(),
        });
        this._decoder = new TextDecoder();
        this._closed = false;
    }

    async send(command, cancellable = null) {
        if (this._closed)
            throw new TorControlError('Tor control connection is closed');

        const bytes = new TextEncoder().encode(`${command}\r\n`);
        await this._output.write_bytes_async(
            new GLib.Bytes(bytes), GLib.PRIORITY_DEFAULT, cancellable);

        const reply = await this._readReply(cancellable);
        if (reply.code !== 250) {
            const message = reply.lines[reply.lines.length - 1].slice(4).trim();
            throw new TorControlError(
                message || `Tor answered with reply code ${reply.code}`,
                reply.code);
        }
        return reply.lines;
    }

    // "250-key=value" continues a reply, "250+key=" starts a data block that
    // runs until a lone ".", and "250 key=value" or "250 OK" ends the reply.
    async _readReply(cancellable) {
        const lines = [];
        let budget = MAX_REPLY_LINES;
        while (budget-- > 0) {
            let line = await this._nextLine(cancellable);

            if (line.charAt(3) === '+') {
                const data = [];
                for (;;) {
                    if (budget-- <= 0)
                        throw new TorControlError('Tor sent an unexpectedly long reply');
                    const dataLine = await this._nextLine(cancellable);
                    if (dataLine === '.')
                        break;
                    data.push(dataLine.startsWith('..') ? dataLine.slice(1) : dataLine);
                }
                line += data.join('\n');
            }

            lines.push(line);
            if (/^\d{3} /.test(line))
                return {lines, code: Number.parseInt(line.slice(0, 3), 10)};
        }
        throw new TorControlError('Tor sent an unexpectedly long reply');
    }

    async _nextLine(cancellable) {
        const line = this._readLine(await this._input.read_line_async(
            GLib.PRIORITY_DEFAULT, cancellable));
        if (line === null)
            throw new TorControlError('Tor closed the control connection');
        return line;
    }

    // GNOME Shell may already have promisified read_line_async with the byte
    // variant, so accept either a string or a byte array and normalise here.
    _readLine(result) {
        let raw = Array.isArray(result) ? result[0] : result;
        if (raw === null || raw === undefined)
            return null;
        if (raw instanceof GLib.Bytes)
            raw = raw.get_data();
        if (typeof raw !== 'string')
            raw = this._decoder.decode(raw);
        return raw.replace(/[\r\n]+$/, '');
    }

    close() {
        if (this._closed)
            return;
        this._closed = true;
        try {
            this._connection.close(null);
        } catch {
            // The connection may already be gone; closing is best effort.
        }
    }
}

export class TorControlClient {
    // `host` may also be a Unix socket path, written as /path or unix:/path.
    constructor({host = '127.0.0.1', port = 9051, cookiePath = ''} = {}) {
        host = host.trim() || '127.0.0.1';
        if (host.startsWith('unix:'))
            this._socketPath = host.slice(5);
        else
            this._socketPath = host.startsWith('/') ? host : null;
        this._host = host;
        this._port = port;
        this._cookiePath = cookiePath.trim();
        this.endpoint = null;
    }

    async query(cancellable = null) {
        return this._withSession(async session => {
            const lines = await session.send(
                'GETINFO version traffic/read traffic/written status/circuit-established',
                cancellable);
            const values = _parseInfoValues(lines);

            return {
                version: values.version ?? 'unknown',
                bytesRead: Number.parseInt(values['traffic/read'] ?? '0', 10) || 0,
                bytesWritten: Number.parseInt(values['traffic/written'] ?? '0', 10) || 0,
                circuitEstablished: values['status/circuit-established'] === '1',
                endpoint: this.endpoint,
            };
        }, cancellable);
    }

    async newIdentity(cancellable = null) {
        await this._withSession(async session => {
            await session.send('SIGNAL NEWNYM', cancellable);
        }, cancellable);
    }

    async _withSession(operation, cancellable) {
        if (cancellable?.is_cancelled())
            throw new CancelledError();

        const connection = await this._connect(cancellable);
        const session = new TorSession(connection);
        try {
            await this._authenticate(session, cancellable);
            return await operation(session);
        } catch (error) {
            if (cancellable?.is_cancelled() || isCancelledError(error))
                throw new CancelledError();
            if (error instanceof TorControlError)
                throw error;
            throw new TorControlError(
                error instanceof GLib.Error ? error.message : String(error));
        } finally {
            session.close();
        }
    }

    async _connect(cancellable) {
        const client = new Gio.SocketClient({
            timeout: CONNECT_TIMEOUT_SECONDS,
            enable_proxy: false,
        });

        if (this._socketPath)
            return this._connectSocket(client, this._socketPath, cancellable);

        try {
            const connection = await client.connect_to_host_async(
                this._host, this._port, cancellable);
            this.endpoint = `${this._host}:${this._port}`;
            return connection;
        } catch (error) {
            if (cancellable?.is_cancelled() || isCancelledError(error))
                throw new CancelledError();

            const fallback = LOOPBACK_HOSTS.includes(this._host)
                ? DEFAULT_CONTROL_SOCKETS.find(path =>
                    GLib.file_test(path, GLib.FileTest.EXISTS))
                : null;
            if (fallback)
                return this._connectSocket(client, fallback, cancellable);

            throw new TorControlError(
                `Could not connect to Tor at ${this._host}:${this._port}. ` +
                'Check that Tor is running and ControlPort is enabled in torrc.');
        }
    }

    async _connectSocket(client, path, cancellable) {
        try {
            const connection = await client.connect_async(
                Gio.UnixSocketAddress.new(path), cancellable);
            this.endpoint = path;
            return connection;
        } catch (error) {
            if (cancellable?.is_cancelled() || isCancelledError(error))
                throw new CancelledError();
            if (error instanceof GLib.Error &&
                error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED))
                throw new TorControlError(`No permission to use the Tor control socket ${path}. ${GROUP_HINT}`);
            throw new TorControlError(
                `Could not connect to the Tor control socket ${path}: ${error.message ?? error}`);
        }
    }

    // PROTOCOLINFO is the one command Tor accepts before authentication; it
    // lists the accepted methods and where the cookie file lives.
    async _authenticate(session, cancellable) {
        const info = _parseProtocolInfo(await session.send('PROTOCOLINFO 1', cancellable));

        if (info.methods.includes('NULL')) {
            await session.send('AUTHENTICATE', cancellable);
            return;
        }
        if (!info.methods.includes('COOKIE')) {
            throw new TorControlError(
                'Tor only accepts password authentication on this control connection. ' +
                'Set CookieAuthentication 1 in torrc and restart Tor.');
        }

        const candidates = this._cookieCandidates(info.cookieFile);
        const cookie = await this._readCookie(candidates, cancellable);
        if (!cookie) {
            throw new TorControlError(
                `Cannot read the Tor control cookie (${candidates.join(', ')}). ${GROUP_HINT}`, 515);
        }

        const hex = Array.from(cookie.contents,
            byte => byte.toString(16).padStart(2, '0')).join('');
        try {
            await session.send(`AUTHENTICATE ${hex}`, cancellable);
        } catch (error) {
            if (isCancelledError(error))
                throw new CancelledError();
            if (error instanceof TorControlError && error.code === 515) {
                throw new TorControlError(
                    `Tor rejected the control cookie at ${cookie.path}. ` +
                    'Check that torrc has CookieAuthentication 1 and restart Tor.', 515);
            }
            throw error;
        }
    }

    async _readCookie(candidates, cancellable) {
        for (const path of candidates) {
            try {
                const result = await Gio.File.new_for_path(path)
                    .load_contents_async(cancellable);
                let contents = Array.isArray(result) ? result[0] : result;
                if (contents instanceof GLib.Bytes)
                    contents = contents.get_data();
                if (typeof contents === 'string')
                    contents = new TextEncoder().encode(contents);
                if (contents?.length >= COOKIE_MIN_LENGTH)
                    return {path, contents};
            } catch (error) {
                if (isCancelledError(error))
                    throw new CancelledError();
                // Try the next candidate location.
            }
        }
        return null;
    }

    _cookieCandidates(reportedPath = null) {
        if (this._cookiePath)
            return [this._cookiePath];
        return [...new Set([reportedPath, ...DEFAULT_COOKIE_PATHS].filter(Boolean))];
    }
}

function _parseProtocolInfo(lines) {
    const info = {methods: [], cookieFile: null};
    for (const line of lines) {
        const body = line.slice(4);
        if (!body.startsWith('AUTH '))
            continue;

        const methods = /\bMETHODS=(\S+)/.exec(body);
        if (methods)
            info.methods = methods[1].split(',');

        const cookieFile = /\bCOOKIEFILE="((?:[^"\\]|\\.)*)"/.exec(body);
        if (cookieFile)
            info.cookieFile = _unquote(cookieFile[1]);
    }
    return info;
}

// Undo the C-style escapes Tor uses inside QuotedString values.
function _unquote(text) {
    const escapes = {n: '\n', r: '\r', t: '\t'};
    return text.replace(/\\([0-7]{1,3}|.)/g, (_match, escaped) =>
        /^[0-7]+$/.test(escaped)
            ? String.fromCharCode(Number.parseInt(escaped, 8))
            : escapes[escaped] ?? escaped);
}

function _parseInfoValues(lines) {
    const values = {};
    for (const line of lines) {
        // Strip the "250-" / "250 " prefix and split "key=value" pairs.
        const body = line.slice(4);
        const separator = body.indexOf('=');
        if (separator === -1)
            continue;
        values[body.slice(0, separator)] = body.slice(separator + 1);
    }
    return values;
}
