"""Generate gnome-extensions branding assets (logo + panel mockup).

The mockup is a drawing of the two dropdown menus as laid out by
``extension.js`` -- not a screenshot. Every IP comes from the RFC 5737
documentation ranges, so no real address ends up in the repository.

    python scripts/make_assets.py

Requires: cairosvg and Pillow.

Outputs:
  assets/logo.svg
  assets/logo.png
  assets/preview.png
  assets/demo.gif
"""

from __future__ import annotations

import io
from pathlib import Path
from xml.sax.saxutils import escape

import cairosvg
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"

FONT = "Cantarell, DejaVu Sans, sans-serif"

LOGO_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1e1b4b"/>
      <stop offset="1" stop-color="#0f172a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <!-- top panel -->
  <rect x="64" y="120" width="384" height="56" rx="28" fill="#242424" stroke="#3a3a3a" stroke-width="4"/>
  <circle cx="330" cy="148" r="14" fill="#33d17a"/>
  <circle cx="390" cy="148" r="14" fill="#a78bfa"/>
  <!-- dropdown -->
  <rect x="200" y="204" width="248" height="208" rx="24" fill="#2e2e2e" stroke="#22d3ee" stroke-width="6"/>
  <rect x="228" y="238" width="168" height="18" rx="9" fill="#e2e8f0"/>
  <rect x="228" y="282" width="120" height="16" rx="8" fill="#94a3b8"/>
  <rect x="228" y="324" width="148" height="16" rx="8" fill="#f6d32d"/>
  <rect x="228" y="366" width="104" height="16" rx="8" fill="#94a3b8"/>
</svg>
"""

TRACEZERO_MENU = [
    ("Last scan 12:04 · profile tor", "#ffffff"),
    ("Exit IP 203.0.113.42 (DE)", "#c0bfbc"),
    None,
    ("Run scan", "#ffffff"),
    ("ip_geo — info: Exit 203.0.113.42 (AS64512, DE)", "#c0bfbc"),
    ("dns_leak — info: 2 resolver(s) configured (private)", "#c0bfbc"),
    ("http_headers — medium: missing Accept-Language", "#f6d32d"),
    ("tls_fingerprint — low: JA3=DEMO000000…", "#5bc0de"),
    None,
    ("Settings", "#ffffff"),
]

SHADOWSHIFT_MENU = [
    ("Tor 0.4.8 · circuit established", "#ffffff"),
    ("1.2 MB read · 310 kB written · rotated 12:03", "#c0bfbc"),
    None,
    ("New identity", "#ffffff"),
    None,
    ("Settings", "#ffffff"),
]


def _menu(x: int, y: int, width: int, title: str, rows: list) -> tuple[str, int]:
    row_h, sep_h, pad = 34, 14, 14
    height = pad * 2 + 40 + sum(sep_h if r is None else row_h for r in rows)
    parts = [
        (
            f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="18" '
            'fill="#2e2e2e" stroke="#444" stroke-width="1.5"/>'
        ),
        (
            f'<text x="{x + 22}" y="{y + pad + 26}" font-family="{FONT}" font-size="19" '
            f'font-weight="bold" fill="#ffffff">{escape(title)}</text>'
        ),
    ]
    cy = y + pad + 40
    for row in rows:
        if row is None:
            parts.append(
                f'<line x1="{x + 18}" x2="{x + width - 18}" y1="{cy + sep_h / 2}" '
                f'y2="{cy + sep_h / 2}" stroke="#4a4a4a" stroke-width="1.5"/>'
            )
            cy += sep_h
            continue
        text, color = row
        parts.append(
            f'<text x="{x + 22}" y="{cy + 23}" font-family="{FONT}" font-size="16" '
            f'fill="{color}">{escape(text)}</text>'
        )
        cy += row_h
    return "\n".join(parts), height


def preview_svg(ready: bool = True) -> str:
    width, height = 1200, 480
    trace_rows = (
        TRACEZERO_MENU
        if ready
        else [
            ("No scan yet", "#ffffff"),
            None,
            ("Run scan", "#ffffff"),
            None,
            ("Settings", "#ffffff"),
        ]
    )
    shadow_rows = (
        SHADOWSHIFT_MENU
        if ready
        else [
            ("Checking Tor…", "#ffffff"),
            None,
            ("New identity", "#ffffff"),
            None,
            ("Settings", "#ffffff"),
        ]
    )
    tz, _ = _menu(40, 74, 560, "TraceZero", trace_rows)
    ss, _ = _menu(640, 74, 520, "ShadowShift", shadow_rows)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">
  <rect width="{width}" height="{height}" fill="#1d1d20"/>
  <rect width="{width}" height="44" fill="#000000"/>
  <text x="{width / 2}" y="29" text-anchor="middle" font-family="{FONT}" font-size="17"
        font-weight="bold" fill="#ffffff">Dec 19  12:04</text>
  <circle cx="1020" cy="22" r="8" fill="#f6d32d"/>
  <circle cx="1050" cy="22" r="8" fill="#33d17a"/>
  <rect x="1072" y="15" width="26" height="14" rx="3" fill="none" stroke="#ffffff" stroke-width="2"/>
  {tz}
  {ss}
  <text x="{width - 24}" y="{height - 16}" text-anchor="end" font-family="{FONT}"
        font-size="13" fill="#77767b">Mockup · synthetic data (RFC 5737 addresses)</text>
</svg>
"""


def main() -> None:
    ASSETS.mkdir(exist_ok=True)
    (ASSETS / "logo.svg").write_text(LOGO_SVG)
    cairosvg.svg2png(
        bytestring=LOGO_SVG.encode(),
        write_to=str(ASSETS / "logo.png"),
        output_width=256,
    )
    cairosvg.svg2png(
        bytestring=preview_svg().encode(),
        write_to=str(ASSETS / "preview.png"),
        output_width=1200,
    )
    frames = [
        Image.open(io.BytesIO(cairosvg.svg2png(bytestring=preview_svg(ready).encode())))
        .convert("RGB")
        .quantize(colors=96)
        for ready in (False, True)
    ]
    frames[0].save(
        ASSETS / "demo.gif",
        save_all=True,
        append_images=frames[1:],
        duration=[1200, 5000],
        loop=0,
    )
    print(f"wrote {ASSETS / 'logo.svg'}, logo.png, preview.png, demo.gif")


if __name__ == "__main__":
    main()
