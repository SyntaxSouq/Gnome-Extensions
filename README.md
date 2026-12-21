<p align="center">
  <img src="assets/logo.png" alt="SyntaxSouq GNOME extensions" width="128" />
</p>

<h1 align="center">GNOME Shell extensions</h1>

<p align="center">
  <strong>Your privacy stack, one click from the top panel.</strong><br/>
  Run <a href="https://github.com/SyntaxSouq/TraceZero">TraceZero</a> scans and control Tor for
  <a href="https://github.com/SyntaxSouq/ShadowShift">ShadowShift</a> from GNOME Shell 45–50.
</p>

<p align="center">
  <a href="tracezero-extension/LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--2.0--or--later-blue.svg"></a>
  <img alt="GNOME Shell" src="https://img.shields.io/badge/GNOME%20Shell-45%E2%80%9350-4a86cf.svg">
  <img alt="GJS ESM" src="https://img.shields.io/badge/GJS-ESM-f7df1e.svg">
  <a href="#contributing"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg"></a>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="Mockup of the TraceZero and ShadowShift dropdown menus (synthetic data)" width="820">
  <br/><sub>Mockup drawn by <code>scripts/make_assets.py</code> from the menu layout in <code>extension.js</code> — synthetic data, not a live screenshot.</sub>
</p>

---

## TL;DR

```sh
git clone https://github.com/SyntaxSouq/Gnome-Extensions.git && cd Gnome-Extensions
gnome-extensions pack --force --schema schemas/org.gnome.shell.extensions.tracezero.gschema.xml \
  --extra-source=lib --extra-source=LICENSE --out-dir /tmp tracezero-extension
gnome-extensions install --force /tmp/tracezero@syntaxsouq.github.io.shell-extension.zip
# log out and back in (Wayland), then:
gnome-extensions enable tracezero@syntaxsouq.github.io
```

The extensions are not on extensions.gnome.org yet; install them from this
repository as shown above.

## What it does

| Folder | Name | UUID | What it does |
| --- | --- | --- | --- |
| [`tracezero-extension/`](tracezero-extension/) | TraceZero | `tracezero@syntaxsouq.github.io` | Runs `tracezero scan` and shows the worst severity, exit IP and probe results in the panel. |
| [`shadowshift-extension/`](shadowshift-extension/) | ShadowShift | `shadowshift@syntaxsouq.github.io` | Pure-GJS Tor ControlPort client: shows Tor status and requests a new identity (`SIGNAL NEWNYM`). |

## Why it exists

| | Terminal only | Generic Tor indicators | **These extensions** |
| --- | :---: | :---: | :---: |
| New identity from the panel | ❌ | ✅ | ✅ |
| No root helpers or `sudo` | ✅ | ⚠️ varies | ✅ |
| Leak / fingerprint scan from the panel | ❌ | ❌ | ✅ via TraceZero |
| Quick Settings tile | ❌ | ⚠️ varies | ✅ |
| No telemetry, no bundled binaries | ✅ | ⚠️ varies | ✅ |

## Shared design

- **GNOME Shell 45–50**, ESM architecture (`resource:///org/gnome/shell/...` imports, `Extension` and
  `ExtensionPreferences` base classes).
- **Targets Debian-based distributions first** (Ubuntu, Zorin OS, Linux Mint, Pop!_OS) but only relies on standard
  GNOME Shell, GJS, Gio and libadwaita APIs, plus either the `tracezero` CLI or a local Tor daemon.
- **Top-panel indicator** in the right-hand system tray area for every extension, plus a **Quick Settings tile**
  added through `QuickSettings.SystemIndicator` / `QuickSettings.QuickMenuToggle`.
- **Preferences** in GTK4 + libadwaita (`prefs.js`), stored with GSettings.
- **GPL-2.0-or-later**, no bundled binaries, no telemetry, full cleanup in `disable()`.
- Each extension directory is self-contained (`metadata.json`, `extension.js`, `prefs.js`, `schemas/`, `stylesheet.css`,
  `lib/`, `LICENSE`, `README.md`). There are no build scripts or translation files.

## Install

Needs **GNOME Shell 45–50**, the `gnome-extensions` command (ships with `gnome-shell`),
and — for the TraceZero tile — the `tracezero-cli` command. Each extension's own README has
full requirements and troubleshooting: [TraceZero](tracezero-extension/README.md) ·
[ShadowShift](shadowshift-extension/README.md). Beginner walkthrough:

### Step 1 — Install prerequisites (once)

Debian/Ubuntu:

```sh
sudo apt update && sudo apt install -y gnome-shell pipx
pipx install tracezero-cli                 # powers the TraceZero tile
sudo apt install -y tor                    # only for the ShadowShift tile
sudo usermod -aG debian-tor $USER          # then log out and back in once
```

Skip anything you already have. The ShadowShift tile needs a local Tor daemon your user
can reach (the group step above, plus a fresh login).

### Step 2 — Download and pack the extensions

```sh
git clone https://github.com/SyntaxSouq/Gnome-Extensions.git && cd Gnome-Extensions

gnome-extensions pack --force \
  --schema schemas/org.gnome.shell.extensions.tracezero.gschema.xml \
  --extra-source=lib --extra-source=LICENSE \
  --out-dir /tmp tracezero-extension
gnome-extensions install --force /tmp/tracezero@syntaxsouq.github.io.shell-extension.zip

gnome-extensions pack --force \
  --schema schemas/org.gnome.shell.extensions.shadowshift.gschema.xml \
  --extra-source=lib --extra-source=LICENSE \
  --out-dir /tmp shadowshift-extension
gnome-extensions install --force /tmp/shadowshift@syntaxsouq.github.io.shell-extension.zip
```

### Step 3 — Log out and back in (Wayland), then enable

```sh
gnome-extensions enable tracezero@syntaxsouq.github.io
gnome-extensions enable shadowshift@syntaxsouq.github.io
```

## Usage

- **TraceZero** — open the panel menu and click **Run scan**. The icon colour follows the worst severity; each probe
  is listed with its summary. Profile, persistence and timeout live in **Settings**.
- **ShadowShift** — the menu shows the Tor version, circuit state and traffic counters. **New identity** sends
  `SIGNAL NEWNYM` and is disabled for Tor's ~10 s cooldown afterwards.

## Privacy & ethics

- **Defensive scope.** Both extensions audit and control *your own* machine: a local TraceZero scan and your own Tor
  daemon. Nothing is sent anywhere except what TraceZero's probes and Tor already do.
- **No privilege escalation.** No `sudo`, `pkexec` or root helpers; Tor access goes through the control socket/cookie
  your user is allowed to read.
- **No telemetry**, no bundled binaries. The extensions make no network requests themselves; the only network traffic
  comes from the `tracezero scan` you start, Tor, and the optional **Install** button in TraceZero's preferences
  (`pipx install tracezero-cli` from PyPI).

## Stack context

These extensions are the **Automate** stage of a small defensive privacy stack — *Rotate → Automate → Verify → Prevent*:

| Stage | Project | Role |
|-------|---------|------|
| Rotate | [ShadowShift](https://github.com/SyntaxSouq/ShadowShift) | Scheduled Tor circuit rotation |
| **Automate** | **gnome-extensions** *(this repo)* · [CommitPrint Action](https://github.com/SyntaxSouq/CommitPrint) | Desktop control and CI audits |
| Verify | [TraceZero](https://github.com/SyntaxSouq/TraceZero) · [CommitPrint](https://github.com/SyntaxSouq/CommitPrint) · [Unvoice](https://github.com/SyntaxSouq/Unvoice) | Network, git-metadata and writing-style linkability |
| Prevent | ClipSentry · TunnelGuard | *Roadmap* |

## Roadmap

- [ ] Publish both extensions on extensions.gnome.org.
- [ ] TraceZero: scheduled background scans once `tracezero watch` lands.
- [ ] ShadowShift: optional TraceZero re-scan after **New identity**.
- [ ] Translations (gettext).

## Contributing

Issues and pull requests are welcome. Please test changes in a nested session
(`dbus-run-session gnome-shell --nested --wayland` on GNOME 45–46, `--devkit` on 48+), keep `disable()` cleaning up
everything `enable()` creates, and run before opening a PR:

```sh
for e in tracezero shadowshift; do
  glib-compile-schemas --strict --dry-run $e-extension/schemas
  gnome-extensions pack --force --schema schemas/org.gnome.shell.extensions.$e.gschema.xml \
    --extra-source=lib --extra-source=LICENSE --out-dir /tmp $e-extension
done
```

## License

Both extensions are licensed under **GPL-2.0-or-later**, see [LICENSE](LICENSE).
