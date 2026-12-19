// SPDX-License-Identifier: GPL-2.0-or-later
//
// Helpers for locating and running the TraceZero CLI and for reading the
// JSON report it writes with `tracezero scan --out`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');

export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];

const BINARY_NAME = 'tracezero';
const MAX_ERROR_LENGTH = 180;

export class CliError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CliError';
    }
}

export class CancelledError extends Error {
    constructor() {
        super('Operation cancelled');
        this.name = 'CancelledError';
    }
}

export function isCancelled(error) {
    return error instanceof CancelledError ||
        (error instanceof GLib.Error &&
         error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
}

export function findBinary(configuredPath = '') {
    const candidates = [];
    const home = GLib.get_home_dir();

    let configured = configuredPath.trim();
    if (configured === '~' || configured.startsWith('~/'))
        configured = GLib.build_filenamev([home, configured.slice(1)]);

    if (configured) {
        candidates.push(configured);
    } else {
        const inPath = GLib.find_program_in_path(BINARY_NAME);
        if (inPath)
            candidates.push(inPath);

        candidates.push(
            GLib.build_filenamev([home, '.local', 'bin', BINARY_NAME]),
            GLib.build_filenamev([home, '.local', 'share', 'pipx', 'venvs', 'tracezero-cli', 'bin', BINARY_NAME]),
            GLib.build_filenamev([home, '.local', 'pipx', 'venvs', 'tracezero-cli', 'bin', BINARY_NAME]),
            `/usr/local/bin/${BINARY_NAME}`
        );
    }

    return candidates.find(path => GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE)) ?? null;
}

export async function runCli(binary, argv, {timeoutSeconds = 180, cancellable = null} = {}) {
    if (cancellable?.is_cancelled())
        throw new CancelledError();

    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    // tracezero prints through Rich, which wraps at 80 columns when it is not
    // attached to a terminal and would split error messages across lines.
    launcher.setenv('COLUMNS', '1000', true);
    const proc = launcher.spawnv([binary, ...argv]);

    // Await the process through an internal cancellable so that both the
    // caller's cancellable and the timeout end communicate_utf8_async() even
    // if a child process keeps the output pipes open.
    const ioCancellable = new Gio.Cancellable();
    let timedOut = false;
    const timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
        timedOut = true;
        proc.force_exit();
        ioCancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });

    let cancelId = 0;
    if (cancellable) {
        cancelId = cancellable.connect(() => {
            proc.force_exit();
            ioCancellable.cancel();
        });
    }

    try {
        const output = await proc.communicate_utf8_async(null, ioCancellable);
        // communicate_utf8_async resolves to [stdout, stderr]; be tolerant of a
        // shell that promisified the method with a different finish function.
        const stdout = _text(Array.isArray(output) ? output[0] : output);
        const stderr = _text(Array.isArray(output) ? output[1] : '');

        if (timedOut)
            throw new CliError(`tracezero timed out after ${timeoutSeconds} seconds`);
        if (cancellable?.is_cancelled())
            throw new CancelledError();
        if (!proc.get_if_exited())
            throw new CliError('tracezero was terminated unexpectedly');
        if (proc.get_exit_status() !== 0)
            throw new CliError(_failureMessage(stdout, stderr, proc.get_exit_status()));

        return {stdout, stderr};
    } catch (error) {
        if (timedOut)
            throw new CliError(`tracezero timed out after ${timeoutSeconds} seconds`);
        if (cancellable?.is_cancelled() || isCancelled(error))
            throw new CancelledError();
        if (error instanceof CliError)
            throw error;
        throw new CliError(error instanceof GLib.Error ? error.message : String(error));
    } finally {
        if (!timedOut)
            GLib.source_remove(timeoutId);
        if (cancelId)
            cancellable.disconnect(cancelId);
    }
}

export function parseReport(text) {
    let payload;
    try {
        payload = JSON.parse(text);
    } catch {
        throw new CliError('tracezero returned an invalid JSON report');
    }

    const session = payload?.session;
    if (!session || !Array.isArray(session.results))
        throw new CliError('tracezero report has no session data');

    const results = session.results.map(result => ({
        name: String(result.name ?? 'unknown'),
        severity: SEVERITIES.includes(result.severity) ? result.severity : 'info',
        summary: typeof result.summary === 'string' ? result.summary.trim() : '',
        ok: result.ok !== false,
    }));

    const worstSeverity = results.reduce(
        (worst, result) =>
            SEVERITIES.indexOf(result.severity) > SEVERITIES.indexOf(worst)
                ? result.severity
                : worst,
        'info');

    return {
        sessionId: String(session.session_id ?? ''),
        startedAt: session.started_at ?? null,
        profile: session.profile ?? 'default',
        exitIp: session.exit_ip ?? null,
        country: session.country ?? null,
        results,
        worstSeverity,
    };
}

function _failureMessage(stdout, stderr, exitCode) {
    let detail = _lastLine(stderr) || _lastLine(stdout) || `exit status ${exitCode}`;
    if (detail.length > MAX_ERROR_LENGTH)
        detail = `${detail.slice(0, MAX_ERROR_LENGTH - 1)}…`;
    return detail;
}

function _lastLine(text) {
    const lines = _text(text)
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);
    return lines[lines.length - 1] ?? '';
}

function _text(value) {
    if (value === null || value === undefined)
        return '';
    if (typeof value === 'string')
        return value;
    if (value instanceof GLib.Bytes)
        return new TextDecoder().decode(value.get_data());
    if (value instanceof Uint8Array)
        return new TextDecoder().decode(value);
    return String(value);
}
