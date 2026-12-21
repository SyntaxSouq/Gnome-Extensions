# TraceZero GNOME Shell Extension

A top-panel indicator and Quick Settings tile for [TraceZero](https://github.com/SyntaxSouq/TraceZero), the
privacy-posture validator CLI. Clicking **Run scan** invokes `tracezero scan`, reads the JSON report written to a
temporary file, and displays the worst severity, exit IP, and per-probe results in the panel dropdown.

- GNOME Shell 45 and newer (ESM extensions, GJS 1.80+)
- Debian-based distributions (Ubuntu, Zorin OS, Linux Mint, Pop!_OS) and other distros with GNOME 45+
- GTK4 + libadwaita preferences window
- No bundled binaries, no telemetry, no root helpers

## Requirements

- GNOME Shell 45, 46, 47, 48, 49 or 50 (`shell-version` in `metadata.json`)
- The `tracezero` CLI: `pipx install tracezero-cli` (on Debian 12+, Ubuntu 23.04+ and derivatives install pipx first
  with `sudo apt install pipx`; `pip install --user` is refused there by PEP 668)
- A working `tracezero scan --profile default --out <file>` invocation on the machine (run it once from a terminal to
  make sure the configured profile and probes work)

The extension looks for the executable in `PATH`, `~/.local/bin`, the default pipx venv locations
(`~/.local/share/pipx/venvs/tracezero-cli/bin` and `~/.local/pipx/venvs/tracezero-cli/bin`), and `/usr/local/bin`.
If your install lives somewhere else, set it in the extension preferences.

## Local installation (for testing)

### Option A: pack and install with `gnome-extensions`

From this directory (the one that contains `tracezero-extension/`):

```sh
gnome-extensions pack --force \
  --schema schemas/org.gnome.shell.extensions.tracezero.gschema.xml \
  --extra-source=lib \
  --extra-source=LICENSE \
  --out-dir /tmp \
  tracezero-extension

gnome-extensions install --force /tmp/tracezero@syntaxsouq.github.io.shell-extension.zip
gnome-extensions enable tracezero@syntaxsouq.github.io
```

`gnome-extensions install` unpacks into `~/.local/share/gnome-shell/extensions/tracezero@syntaxsouq.github.io/` and
compiles the GSettings schema for you. On Wayland (the default on Ubuntu, Zorin OS, Mint and Pop!_OS), GNOME Shell only
scans extension directories at startup, so **log out and log back in** after installing or updating. On X11 you can
press `Alt+F2`, type `r` and hit Enter instead.

### Option B: copy the folder

```sh
mkdir -p ~/.local/share/gnome-shell/extensions
cp -r tracezero-extension ~/.local/share/gnome-shell/extensions/tracezero@syntaxsouq.github.io
glib-compile-schemas ~/.local/share/gnome-shell/extensions/tracezero@syntaxsouq.github.io/schemas
gnome-extensions enable tracezero@syntaxsouq.github.io
```

The folder name must match the `uuid` in `metadata.json`, and `glib-compile-schemas` must be run or the extension
cannot read its settings. Log out and log back in again as described above.

### Running in a nested development session

If you do not want to install into your main session:

```sh
# GNOME 45–46
dbus-run-session gnome-shell --nested --wayland

# GNOME 48+
dbus-run-session gnome-shell --devkit --wayland
```

The nested shell reads the same `~/.local/share/gnome-shell/extensions/` directory.

### Open the preferences

```sh
gnome-extensions prefs tracezero@syntaxsouq.github.io
```

or open the **Extensions** app and click the gear icon next to TraceZero.

## Usage

- **Top panel:** the shield icon is added to the right-hand system tray area. Its colour reflects the worst severity
  of the last scan (`info` green, `low` teal, `medium` yellow, `high` orange, `critical` and errors red) and turns
  grey when no scan has run yet.
- **Panel dropdown:** shows the last scan time, profile, exit IP, one line per probe, **Run scan**, and **Settings**.
  Probes with `medium`, `high` or `critical` severity are highlighted. The scan button is disabled while a scan is running.
- **Quick Settings:** a **TraceZero** tile is placed in the Quick Settings grid. Clicking it starts a scan; the tile
  subtitle mirrors the panel status.
- Only one scan runs at a time. A scan that exceeds the configured timeout is terminated, and disabling the extension
  cancels a running scan and deletes its temporary report file.

## Preferences

| Setting | Schema key | Description |
| --- | --- | --- |
| Profile | `profile` | Profile passed to `tracezero scan --profile` (default `default`) |
| Scan timeout | `scan-timeout` | Seconds before the process is terminated (30–1800) |
| Save scans to history | `persist` | Passes `--persist` instead of `--no-persist` |
| Executable path | `binary-path` | Optional path to `tracezero` (`~/` is expanded); auto-detected when empty |

The preferences page also has an **Install tracezero-cli** button that runs `pipx install tracezero-cli` (or
`python3 -m pip install --user tracezero-cli` when pipx is not installed). It only runs when you click it. If pip
refuses the install because the system Python is externally managed, the button tells you to install pipx first.
The panel picks up a newly installed or configured executable without a restart.

## Troubleshooting

- Watch shell logs: `journalctl -f -o cat /usr/bin/gnome-shell`
- Check state: `gnome-extensions info tracezero@syntaxsouq.github.io`
- **"tracezero CLI not found"** in the menu: install `tracezero-cli`, open Settings and set the executable path, or
  use the Install button.
- **"Scan failed"**: run the same command in a terminal to see the full error:
  `tracezero scan --profile default --no-persist --no-compare --out /tmp/tz.json`
- Settings not saving or "schema not installed": re-run `glib-compile-schemas` on the extension's `schemas/` folder
  (or reinstall the zip).

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
