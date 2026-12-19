# ShadowShift GNOME Shell Extension

A top-panel indicator and Quick Settings tile for [ShadowShift](https://github.com/SyntaxSouq/ShadowShift).
It shows Tor status and traffic counters and requests a new Tor identity (`SIGNAL NEWNYM`) over the Tor ControlPort.

The extension is a **pure-GJS Tor control client**: it connects to `127.0.0.1:9051` (or, when that port is closed, to
Tor's `/run/tor/control` socket), authenticates with Tor's control cookie, and sends control commands directly. It
does not spawn privileged subprocesses, call sudo, or depend on systemd or the original ShadowShift shell scripts. That
keeps it within the GNOME Shell extension review guidelines.

- GNOME Shell 45 and newer (ESM extensions, GJS 1.80+)
- Debian-based distributions (Ubuntu, Zorin OS, Linux Mint, Pop!_OS) and other distros with GNOME 45+
- GTK4 + libadwaita preferences window
- No bundled binaries, no telemetry, no root helpers

## Requirements

- GNOME Shell 45, 46, 47, 48, 49 or 50 (`shell-version` in `metadata.json`)
- The Tor daemon running locally (`sudo apt install tor`, `sudo systemctl enable --now tor`)
- Your user allowed to use Tor's control socket and cookie. On Debian and Ubuntu that group is `debian-tor`:

  ```sh
  sudo usermod -aG debian-tor "$USER"
  ```

  Group changes only apply to new sessions, so **log out and log back in** (a reboot also works).
- Verify access before installing:

  ```sh
  test -r /run/tor/control.authcookie && test -w /run/tor/control && echo "tor control usable"
  ```

That is all a stock Debian or Ubuntu `tor` package needs: it already exposes the `/run/tor/control` socket and the
`/run/tor/control.authcookie` cookie to the `debian-tor` group, with `ControlPort` left disabled. The extension tries
`127.0.0.1:9051` first and falls back to that socket when the port is closed.

On other distributions (Fedora and Arch usually use the `tor` group) or with a custom Tor, enable a ControlPort with
cookie authentication in `/etc/tor/torrc` and restart Tor (`sudo systemctl restart tor`):

```
ControlPort 9051
CookieAuthentication 1
```

The cookie location is read from Tor itself (`PROTOCOLINFO`), with `/run/tor/control.authcookie`,
`/var/run/tor/control.authcookie` and `/var/lib/tor/control_auth_cookie` as fallbacks; set an explicit path in the
preferences only if Tor reports a path you cannot read directly.

## Local installation (for testing)

### Option A: pack and install with `gnome-extensions`

From the directory that contains `shadowshift-extension/`:

```sh
gnome-extensions pack --force \
  --schema schemas/org.gnome.shell.extensions.shadowshift.gschema.xml \
  --extra-source=lib \
  --extra-source=LICENSE \
  --out-dir /tmp \
  shadowshift-extension

gnome-extensions install --force /tmp/shadowshift@syntaxsouq.github.io.shell-extension.zip
gnome-extensions enable shadowshift@syntaxsouq.github.io
```

`gnome-extensions install` unpacks into `~/.local/share/gnome-shell/extensions/shadowshift@syntaxsouq.github.io/` and
compiles the GSettings schema. On Wayland (the default on Ubuntu, Zorin OS, Mint and Pop!_OS), GNOME Shell only scans
extension directories at startup, so **log out and log back in** after installing or updating. On X11 you can press
`Alt+F2`, type `r` and hit Enter instead.

### Option B: copy the folder

```sh
mkdir -p ~/.local/share/gnome-shell/extensions
cp -r shadowshift-extension ~/.local/share/gnome-shell/extensions/shadowshift@syntaxsouq.github.io
glib-compile-schemas ~/.local/share/gnome-shell/extensions/shadowshift@syntaxsouq.github.io/schemas
gnome-extensions enable shadowshift@syntaxsouq.github.io
```

The folder name must match the `uuid` in `metadata.json`, and `glib-compile-schemas` must be run or the extension
cannot read its settings. Log out and log back in again as described above.

### Running in a nested development session

```sh
# GNOME 45–46
dbus-run-session gnome-shell --nested --wayland

# GNOME 48+
dbus-run-session gnome-shell --devkit --wayland
```

### Open the preferences

```sh
gnome-extensions prefs shadowshift@syntaxsouq.github.io
```

or open the **Extensions** app and click the gear icon next to ShadowShift.

## Usage

- **Top panel:** a VPN-style icon is added to the right-hand system tray area.
  - grey: status unknown (no successful check yet)
  - green: Tor control works and a circuit is established
  - yellow: Tor control works, but no circuit is established yet (for example while Tor is still bootstrapping)
  - red: connection, authentication or command failed
- **Panel dropdown:** Tor version, read/written traffic counters, last rotation time, **New identity**, and
  **Settings**. Opening the menu refreshes the status.
- **New identity:** sends `SIGNAL NEWNYM` and refreshes the status. Tor accepts at most one `NEWNYM` every 10 seconds
  (it answers OK but delays faster requests), so the menu item stays disabled for 10 seconds after each rotation.
  Existing streams keep their current circuit until they close, so a new exit IP is not immediate for every
  connection.
- **Quick Settings:** a **ShadowShift** tile is placed in the Quick Settings grid. Clicking it requests a new identity;
  the subtitle shows `Checking…`, `Tor connected`, `No circuit`, `Rotated HH:MM` or `Tor unavailable`.
- **Automatic rotation:** when enabled in preferences, a timer requests a new identity every N minutes while the
  extension is enabled in your desktop session. It is not a system service; for rotation without a logged-in session,
  use ShadowShift's original systemd timer. The timer stops when the extension is disabled or you log out.

## Preferences

| Setting | Schema key | Description |
| --- | --- | --- |
| Control host | `control-host` | Tor ControlPort host (default `127.0.0.1`), or a control socket as `unix:/run/tor/control` |
| Control port | `control-port` | Tor ControlPort (default `9051`) |
| Control cookie path | `cookie-path` | Optional explicit cookie path; uses the path Tor reports when empty |
| Rotate automatically | `auto-rotate` | Enables the rotation timer |
| Interval | `rotate-interval` | Minutes between automatic rotations (1–1440) |

The preferences page includes **Test connection**, which uses the same control client to query Tor and shows the
version, whether a circuit is established and which port or socket answered.

## Troubleshooting

- Watch shell logs: `journalctl -f -o cat /usr/bin/gnome-shell`
- Check state: `gnome-extensions info shadowshift@syntaxsouq.github.io`
- **"Could not connect to Tor at 127.0.0.1:9051"**: Tor is not running, or it has neither `ControlPort` enabled nor a
  `/run/tor/control` socket. Check `systemctl status tor`, `ss -ltn | grep 9051` and `ls -l /run/tor/control`.
- **"No permission to use the Tor control socket"** or **"Cannot read the Tor control cookie"**: your user is not in
  the `debian-tor` (or `tor`) group in the current graphical session. Log out and back in, and check
  `ls -l /run/tor/control /run/tor/control.authcookie`.
- **"Tor rejected the control cookie"**: the cookie changed or does not belong to this Tor instance. Restart Tor and
  retry.
- **"Tor only accepts password authentication"**: torrc sets `HashedControlPassword` without
  `CookieAuthentication 1`. Enable cookie authentication and restart Tor.
- **The indicator is red after changing host/port/cookie**: reopen the panel dropdown or click the Quick Settings tile
  to retry.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
