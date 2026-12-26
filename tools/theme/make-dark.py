# Writes the overlay's dark theme ("Night", like the website): for every colour in the overlay's
# compiled styles, a matching rule under html[data-theme="dark"] with that colour mapped to the dark
# palette. Light panels become near-black, dark text becomes light, and accents (green/red, your
# pink, parse colours, links) keep their hue but are brightened to read on dark.
# Hand-tuned details live in apps/web/src/styles/_overlay-dark-tune.scss, which loads after this.
# Run after changing overlay styles: python3 tools/theme/make-dark.py
import colorsys
import os
import re
import subprocess
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
WEB = os.path.join(ROOT, "apps/web")
STY = os.path.join(WEB, "src/styles")
OUT = os.path.join(STY, "_overlay-dark.scss")

# Night palette (the website's).
BG, CELL, SUB, LINE, LINE2 = (
    (15, 19, 24),
    (23, 28, 35),
    (30, 36, 45),
    (42, 49, 59),
    (58, 66, 80),
)
TXT, TXT2, MUT = (244, 239, 230), (201, 206, 213), (154, 163, 174)


def compile_css(ours=True):
    src = open(os.path.join(STY, "overlay.scss")).read()
    src = re.sub(r'@use "overlay-dark[^"]*";\n?', "", src)
    if not ours:  # the library's styles alone, to leave them out
        src = re.sub(
            r'@use "(overlay-app|overlay-maple|overlay-m1)";\n?', "", src
        )
    with tempfile.NamedTemporaryFile(
        "w", suffix=".scss", dir=STY, delete=False
    ) as f:
        f.write(src)
        tmp = f.name
    try:
        return subprocess.run(
            [
                os.path.join(WEB, "node_modules/.bin/sass"),
                "--no-source-map",
                "--style=expanded",
                "--quiet",
                "--load-path=" + os.path.join(WEB, "node_modules"),
                "--load-path=" + os.path.join(ROOT, "node_modules"),
                tmp,
            ],
            check=True,
            capture_output=True,
            text=True,
            cwd=WEB,
        ).stdout
    finally:
        os.unlink(tmp)


NAMED = {
    "white": (255, 255, 255),
    "black": (0, 0, 0),
    "#fff": (255, 255, 255),
    "#000": (0, 0, 0),
}
COLOR = re.compile(
    r"#[0-9a-fA-F]{3,8}\b|rgba?\((?:[^()]|\([^()]*\))*\)|\bwhite\b|\bblack\b"
)


def parse(tok):
    t = tok.lower()
    if t in NAMED:
        return NAMED[t] + (1.0,)
    if t.startswith("#"):
        h = t[1:]
        if len(h) in (3, 4):
            h = "".join(c * 2 for c in h)
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)
    nums = re.findall(r"[\d.]+%?", t)
    if len(nums) < 3:
        return None

    def ch(v):
        return (
            round(float(v[:-1]) * 2.55) if v.endswith("%") else round(float(v))
        )

    a = 1.0
    if len(nums) > 3:
        a = (
            float(nums[3][:-1]) / 100
            if nums[3].endswith("%")
            else float(nums[3])
        )
    return (ch(nums[0]), ch(nums[1]), ch(nums[2]), a)


def fmt(c, a):
    r, g, b = (max(0, min(255, round(x))) for x in c)
    return (
        f"#{r:02x}{g:02x}{b:02x}"
        if a >= 0.999
        else f"rgba({r}, {g}, {b}, {round(a, 3)})"
    )


def hls(c):
    return colorsys.rgb_to_hls(*(x / 255 for x in c))


def rgb(h, l, s):
    return tuple(x * 255 for x in colorsys.hls_to_rgb(h, l, s))


def map_color(c, role):
    r, g, b, a = c
    h, l, s = hls((r, g, b))
    grey = s < 0.36 or l > 0.93 or l < 0.06
    # Pure black/white overlays (shadows, sheen): keep shadows, turn light sheens into faint light.
    if (r, g, b) == (0, 0, 0) and a < 1:
        return (
            fmt((0, 0, 0), min(1, a * 1.6))
            if role != "bg"
            else fmt((255, 255, 255), a * 0.9)
        )
    if (r, g, b) == (255, 255, 255) and a < 1:
        return (
            fmt((255, 255, 255), a * 0.12)
            if role == "bg"
            else fmt((255, 255, 255), a * 0.5)
        )
    if role == "text":
        if grey:
            return fmt(
                TXT
                if l < 0.3
                else TXT2
                if l < 0.5
                else MUT
                if l < 0.75
                else (l > 0.9 and TXT or MUT),
                a,
            )
        return fmt(
            rgb(h, max(l, 0.68), min(1, s * 1.05)), a
        )  # coloured text: brighten
    if role == "border":
        if grey:
            return fmt(
                LINE
                if l > 0.72
                else LINE2
                if l > 0.4
                else (r, g, b)
                if l < 0.2
                else LINE2,
                a,
            )  # near-black borders (gauges) stay
        if l > 0.82:
            return fmt(rgb(h, 0.3, s * 0.6), a)  # pale tinted border
        return fmt(rgb(h, max(l, 0.5), s), a)
    # backgrounds: light panels (even tinted ones) go dark; vivid accents stay
    if grey or (l > 0.7 and s < 0.6):
        if l > 0.9:
            return fmt(CELL, a)
        if l > 0.78:
            return fmt(SUB if l < 0.86 else CELL, a)
        if l > 0.55:
            return fmt(LINE, a)
        return fmt((r, g, b), a) if l < 0.25 else fmt(LINE2, a)
    if l > 0.85:
        return fmt(
            rgb(h, 0.16, min(0.6, s * 0.7)), a
        )  # pale tint (e.g. yellow note) → deep tint
    return fmt((r, g, b), a)  # saturated accents stay


PROPS = {
    "color": "text",
    "fill": "text",
    "stroke": "text",
    "caret-color": "text",
    "text-decoration-color": "text",
    "-webkit-text-fill-color": "text",
    "background": "bg",
    "background-color": "bg",
    "background-image": "bg",
    "border": "border",
    "border-color": "border",
    "border-top": "border",
    "border-bottom": "border",
    "border-left": "border",
    "border-right": "border",
    "border-top-color": "border",
    "border-bottom-color": "border",
    "border-left-color": "border",
    "border-right-color": "border",
    "outline": "border",
    "outline-color": "border",
    "box-shadow": "border",
    "text-shadow": "border",
}


def swap(tok, role):
    # rgba(r, g, b, var(--alpha)): map the colour, keep the transparency expression.
    vm = re.match(
        r"(rgba?)\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*(.*var\(.*)\)$",
        tok,
        re.S,
    )
    if vm:
        m = map_color(
            (float(vm.group(2)), float(vm.group(3)), float(vm.group(4)), 1.0),
            role,
        )
        c = parse(m)
        return f"rgba({c[0]}, {c[1]}, {c[2]}, {vm.group(5)})"
    c = parse(tok)
    return map_color(c, role) if c else tok


def strip_comments(css):
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def blocks(css):
    """Yield (prelude, body) at this level."""
    i, n = 0, len(css)
    while i < n:
        j = css.find("{", i)
        if j < 0:
            break
        pre = css[i:j].strip()
        depth, k = 1, j + 1
        while k < n and depth:
            if css[k] == "{":
                depth += 1
            elif css[k] == "}":
                depth -= 1
            k += 1
        yield pre, css[j + 1 : k - 1]
        i = k


def scope(sel):
    out = []
    for s in sel.split(","):
        s = s.strip()
        if not s:
            continue
        if s.startswith(":root") or s == "html":
            out.append(
                'html[data-theme="dark"]'
                + s[len(":root") if s.startswith(":root") else 4 :]
            )
        elif s.startswith("html"):
            out.append('html[data-theme="dark"]' + s[4:])
        else:
            out.append('html[data-theme="dark"] ' + s)
    return ",\n".join(out)


LIB = set()


def flatten(css, media=""):
    """Every declaration in order: (media, selector, property, value)."""
    for pre, body in blocks(css):
        if pre.startswith("@"):
            if re.match(r"@(media|supports)", pre):
                yield from flatten(body, pre)
            continue
        lib = (pre, body.strip()) in LIB
        for sel in [x.strip() for x in pre.split(",") if x.strip()]:
            for d in body.split(";"):
                if ":" not in d:
                    continue
                p, v = d.split(":", 1)
                yield media, sel, p.strip().lower(), v.strip(), lib


COLOR_FAMILY = {
    "border": {
        "border",
        "border-color",
        "border-top",
        "border-bottom",
        "border-left",
        "border-right",
        "border-top-color",
        "border-bottom-color",
        "border-left-color",
        "border-right-color",
    },
    "background": {"background", "background-color", "background-image"},
    "outline": {"outline", "outline-color"},
}


def family(p):
    # A later "border: 0" or "background: none" cancels an earlier colour on the same element
    # (but border-radius, background-size and the like don't).
    for f, props in COLOR_FAMILY.items():
        if p in props:
            return f
    return p


def vivid_gradient(v):
    if "gradient" not in v:
        return False
    for m in COLOR.finditer(v):
        c = parse(m.group(0))
        if c:
            h, l, sat = hls(c[:3])
            if sat > 0.6 and 0.3 < l < 0.75:
                return True
    return False


def convert(css):
    decls = list(flatten(css))
    last = {}
    for i, (media, sel, p, v, lib) in enumerate(decls):
        last[(media, sel, family(p))] = i
    # Elements that keep a bright background (gold gauges, lime buttons): their text stays as it is.
    keep = set()
    for media, sel, p, v, lib in decls:
        if PROPS.get(p) == "bg" and vivid_gradient(v):
            keep.add((media, sel))
    rules = {}  # (media, selector) -> [decl]
    for i, (media, sel, p, v, lib) in enumerate(decls):
        if lib:
            continue
        role = PROPS.get(p)
        if not role and not (p.startswith("--") and COLOR.search(v)):
            continue
        if last[(media, sel, family(p))] != i and family(p) in (
            "border",
            "background",
            "outline",
        ):
            # Only the last word on this family counts, unless that last word is itself a colour longhand we also convert.
            j = last[(media, sel, family(p))]
            if not COLOR.search(decls[j][3]) or decls[j][2] == p:
                continue
        if last.get((media, sel, p), i) != i and family(p) == p:
            continue
        # Colours that stay (gold gauges, green/red, text on bright buttons) are written too, unchanged,
        # so they still win over the dark rules written for less specific selectors.
        if (role == "bg" and vivid_gradient(v)) or (
            role == "text" and (media, sel) in keep
        ):
            rules.setdefault((media, sel), []).append(f"{p}: {v};")
            continue
        role = role or ("text" if re.search(r"ink|txt|text|fg", p) else "bg")
        nv = COLOR.sub(lambda m: swap(m.group(0), role), v)
        rules.setdefault((media, sel), []).append(f"{p}: {nv};")
    out, bym = [], {}
    for (media, sel), ds in rules.items():
        bym.setdefault(media, []).append((sel, ds))
    for media, items in bym.items():
        ind = "  " if media else ""
        body = "".join(
            f"{ind}{scope(sel)} {{\n"
            + "\n".join(f"{ind}  {d}" for d in ds)
            + f"\n{ind}}}\n"
            for sel, ds in items
        )
        out.append(f"{media} {{\n{body}}}\n" if media else body)
    return "".join(out)


def collect(css):
    for pre, body in blocks(css):
        if re.match(r"@(media|supports)", pre):
            collect(body)
        elif not pre.startswith("@"):
            LIB.add((pre, body.strip()))


collect(strip_comments(compile_css(ours=False)))
css = strip_comments(compile_css())
body = convert(css)
open(OUT, "w").write(
    "// Generated by tools/theme/make-dark.py from the overlay's styles: do not edit by hand.\n"
    '// The dark theme ("Night"); hand-tuned details are in _overlay-dark-tune.scss.\n\n'
    + body
)
print(OUT, len(body), "bytes")
