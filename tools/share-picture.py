"""Draws the picture shown when the site's link is shared (assets/img/share.png).

The same dots are scattered on the left and sorted on the right. The name and heading
are read from index.html, so run this again if either changes, then raise the ?v=
number on the og:image line there.
Usage: python tools/share-picture.py (needs Pillow)
"""
import html
import random
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
WIDTH, HEIGHT = 1200, 630
SCALE = 4  # drawn larger, then shrunk, so the edges come out smooth
PAPER, INK, ACCENT = "#102327", "#f3f5f7", "#88d8de"  # the site's dark colours
# Colour, radius and how many, smallest first
DOTS = [("#d62839", 9, 8), ("#7b3fa0", 12, 7), ("#f7a8b8", 15, 6),
        ("#f2c14e", 19, 5), ("#9bd770", 24, 4), ("#2e8b3d", 32, 3)]
TOP, BOTTOM = 79, 551  # the text and the sorted dots share these edges

page = (ROOT / "index.html").read_text(encoding="utf-8")
name = html.unescape(re.search(r'<h1 id="headline">(.*?)</h1>', page)[1])
heading = html.unescape(re.search(r'<p class="lead">(.*?)</p>', page)[1])

image = Image.new("RGB", (WIDTH * SCALE, HEIGHT * SCALE), PAPER)
draw = ImageDraw.Draw(image)


def dot(x, y, r, colour):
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
    start = -ink(text[0], face)[0]
    letters = [(start + face.getlength(text[:i + 1]) - face.getlength(c) + i * spacing * face.size, c)
               for i, c in enumerate(text)]
    x, last = letters[-1]
    return letters, x + ink(last, face)[1]


def write(text, face, spacing, x, baseline, colour):
    for offset, letter in place(text, face, spacing)[0]:
        draw.text((x + offset, baseline * SCALE), letter, font=face, fill=colour, anchor="ls")


# Messy: scattered, some running off the edge
rng = random.Random(3)
scattered = []
for colour, r, count in reversed(DOTS):
    while count:
        x, y = rng.uniform(r - 26, 280 - r), rng.uniform(r - 26, HEIGHT + 26 - r)
        if all((x - a) ** 2 + (y - b) ** 2 > (r + q + 2) ** 2 for a, b, q in scattered):
            scattered.append((x, y, r))
            dot(x, y, r, colour)
            count -= 1

# Sorted: one neat row for each kind
left, right = 920, 1160
gap = (BOTTOM - TOP - sum(2 * r for _, r, _ in DOTS)) / (len(DOTS) - 1)
y = TOP
for colour, r, count in DOTS:
    for i in range(count):
        dot(left + r + i * (right - left - 2 * r) / (count - 1), y + r, r, colour)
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
    write(word, big, -.045, x, 209 + 184 * i, INK)
for i, line in enumerate(lines):
    write(line, small, -.02, x, BOTTOM - 60 * (len(lines) - 1 - i), ACCENT)

out = ROOT / "assets/img/share.png"
image.resize((WIDTH, HEIGHT), Image.LANCZOS).save(out, optimize=True)
print(f"{out.relative_to(ROOT).as_posix()}: {WIDTH}x{HEIGHT}, {out.stat().st_size // 1024} KB, heading on {len(lines)} lines")
