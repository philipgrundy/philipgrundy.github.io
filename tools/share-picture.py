"""Draws the pictures shown when links to the site are shared, into assets/img/.

share.png: the same dots messy and sorted, around the name and heading from index.html.
share-suika.png, share-shaders.png: close-ups of the two drawings on the Projects page.
Run it again if any of those change, then raise the ?v= numbers on the og:image lines.
Usage: python tools/share-picture.py (needs Pillow)
"""
import html
import random
import re
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
WIDTH, HEIGHT = 1200, 630
SCALE = 4  # drawn larger, then shrunk, so the edges come out smooth
# The site's dark colours
PAPER, INK, ACCENT = "#102327", "#f3f5f7", "#88d8de"
BOARD, WALL, SWATCH = "#172e33", "#a9bdca", "#1b1534"


def start(background):
    image = Image.new("RGB", (WIDTH * SCALE, HEIGHT * SCALE), background)
    return image, ImageDraw.Draw(image)


def save(image, filename, colours=None):
    out = ROOT / "assets/img" / filename
    image = image.resize((WIDTH, HEIGHT), Image.LANCZOS)
    if colours:  # fewer colours make a much smaller file
        image = image.quantize(colours, dither=Image.Dither.NONE)
    image.save(out, optimize=True)
    print(f"{out.relative_to(ROOT).as_posix()}: {WIDTH}x{HEIGHT}, {out.stat().st_size // 1024} KB")


def dot(draw, x, y, r, colour):
    draw.ellipse([(x - r) * SCALE, (y - r) * SCALE, (x + r) * SCALE, (y + r) * SCALE], fill=colour)


def font(weight, size):
    return ImageFont.truetype(str(ROOT / f"assets/fonts/FiraSans-{weight}.woff2"), size * SCALE)


def ink(letter, face):
    """Left and right edges of the drawn letter, measured from where it starts."""
    test = Image.new("L", (face.size * 3, face.size * 3))
    ImageDraw.Draw(test).text((face.size, face.size * 2), letter, font=face, fill=255, anchor="ls")
    box = test.getbbox()
    return box[0] - face.size, box[2] - face.size


def place(text, face, spacing):
    """Letters with their x positions, starting at the visible edge of the first one, and the total width."""
    first = -ink(text[0], face)[0]
    letters = [(first + face.getlength(text[:i + 1]) - face.getlength(c) + i * spacing * face.size, c)
               for i, c in enumerate(text)]
    x, last = letters[-1]
    return letters, x + ink(last, face)[1]


def write(draw, text, face, spacing, x, baseline, colour):
    for offset, letter in place(text, face, spacing)[0]:
        draw.text((x + offset, baseline * SCALE), letter, font=face, fill=colour, anchor="ls")


def home():
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    name = html.unescape(re.search(r'<h1 id="headline">(.*?)</h1>', page)[1])
    heading = html.unescape(re.search(r'<p class="lead">(.*?)</p>', page)[1])
    # Colour, radius and how many, smallest first
    dots = [("#d62839", 9, 8), ("#7b3fa0", 12, 7), ("#f7a8b8", 15, 6),
            ("#f2c14e", 19, 5), ("#9bd770", 24, 4), ("#2e8b3d", 32, 3)]
    top, bottom = 79, 551  # the text and the sorted dots share these edges
    image, draw = start(PAPER)

    # Messy: scattered, some running off the edge
    rng = random.Random(3)
    scattered = []
    for colour, r, count in reversed(dots):
        while count:
            x, y = rng.uniform(r - 26, 280 - r), rng.uniform(r - 26, HEIGHT + 26 - r)
            if all((x - a) ** 2 + (y - b) ** 2 > (r + q + 2) ** 2 for a, b, q in scattered):
                scattered.append((x, y, r))
                dot(draw, x, y, r, colour)
                count -= 1

    # Sorted: one neat row for each kind
    left, right = 920, 1160
    gap = (bottom - top - sum(2 * r for _, r, _ in dots)) / (len(dots) - 1)
    y = top
    for colour, r, count in dots:
        for i in range(count):
            dot(draw, left + r + i * (right - left - 2 * r) / (count - 1), y + r, r, colour)
        y += 2 * r + gap

    # Name and heading, kept inside the middle square because some apps crop to it
    big, small = font(300, 188), font(500, 50)
    words = name.split()
    block = max(place(word, big, -.045)[1] for word in words)
    lines = [""]
    for word in heading.split():
        longer = f"{lines[-1]} {word}".strip()
        if place(longer, small, -.02)[1] <= block:
            lines[-1] = longer
        else:
            lines.append(word)
    x = (WIDTH * SCALE - block) / 2
    for i, word in enumerate(words):
        write(draw, word, big, -.045, x, 209 + 184 * i, INK)
    for i, line in enumerate(lines):
        write(draw, line, small, -.02, x, bottom - 60 * (len(lines) - 1 - i), ACCENT)
    save(image, "share.png")


def projects_drawing(pattern):
    page = (ROOT / "projects/index.html").read_text(encoding="utf-8")
    drawing = re.search(pattern + r'.*?viewBox="([^"]*)".*?</svg>', page, re.S)
    return drawing[0], [float(n) for n in drawing[1].split()]


def suika():
    """The bottom of the board, filling the picture."""
    board, (left, top, width, height) = projects_drawing(r'<svg class="board-svg"')
    zoom = WIDTH / width
    top += height - HEIGHT / zoom
    image, draw = start(BOARD)
    wall = [((x - left) * zoom * SCALE, (y - top) * zoom * SCALE) for x, y in ((51, 24), (51, 712), (603, 712), (603, 24))]
    draw.line(wall, fill=WALL, width=round(8 * zoom * SCALE), joint="curve")
    fruit = None
    for x, y, r, colour, opacity in re.findall(
            r'<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="(#\w+)"(?: fill-opacity="([\d.]+)")?/>', board):
        if opacity:  # the shine on the fruit just drawn
            colour = tuple(round(c + (255 - c) * float(opacity)) for c in ImageColor.getrgb(fruit))
        else:
            fruit = colour
        dot(draw, (float(x) - left) * zoom, (float(y) - top) * zoom, float(r) * zoom, colour)
    save(image, "share-suika.png")


def shaders():
    """The middle of the wave drawing, filling the picture."""
    waves, (left, top, width, height) = projects_drawing(r'class="thumb swatch"[^>]*><svg')
    zoom = WIDTH / width
    top += (height - HEIGHT / zoom) / 2
    image, draw = start(SWATCH)
    for path, colour in re.findall(r'<path d="([^"]*)" stroke="([^"]*)"', waves):
        x0, y0, x1, y1, x2, y2, x3, y3 = map(float, re.findall(r"-?[\d.]+", path))
        curve = []
        for i in range(301):
            t = i / 300
            a, b, c, d = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3
            curve.append(((a * x0 + b * x1 + c * x2 + d * x3 - left) * zoom * SCALE,
                          (a * y0 + b * y1 + c * y2 + d * y3 - top) * zoom * SCALE))
        draw.line(curve, fill=ImageColor.getrgb(colour), width=round(1.25 * zoom * SCALE), joint="curve")
    save(image, "share-shaders.png", colours=256)


home()
suika()
shaders()
