"""Generate the Part B report diagrams (architecture, ERD, sitemap, wireframes, auth flow)."""
import math
import os

from PIL import Image, ImageDraw, ImageFont

OUT = r"C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb\docs\figures"
os.makedirs(OUT, exist_ok=True)

INK = (15, 44, 58)
TEAL = (17, 107, 112)
TEAL_LIGHT = (223, 238, 236)
PAPER = (255, 255, 255)
MUTED = (92, 111, 107)
LINE = (190, 208, 203)

S = 2


def font(size, bold=False):
    path = os.path.join(r"C:\Windows\Fonts", "segoeuib.ttf" if bold else "segoeui.ttf")
    return ImageFont.truetype(path, size) if os.path.exists(path) else ImageFont.load_default()


def canvas(w, h, bg=PAPER):
    return Image.new("RGB", (w * S, h * S), bg)


def finish(image, name):
    image.save(os.path.join(OUT, name), optimize=True)
    print("saved", name, image.size)


def entity(draw, x, y, w, title, lines, size=10, pad=12, fill=PAPER, outline=TEAL):
    line_h = size + 7
    head_h = size + 12
    h = pad * 2 + head_h + len(lines) * line_h
    draw.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], radius=10 * S, fill=fill, outline=outline, width=2 * S)
    draw.text((x * S + pad * S, y * S + pad * S), title, font=font(size + 1, True), fill=INK)
    yy = y + pad + head_h
    for line in lines:
        draw.text((x * S + pad * S, yy * S), line, font=font(size - 1), fill=MUTED)
        yy += line_h
    return (x, y, x + w, y + h)


def arrow(draw, start, end, label=None, label_offset=(0, -12), dashed=False, color=TEAL):
    x0, y0 = start[0] * S, start[1] * S
    x1, y1 = end[0] * S, end[1] * S
    if dashed:
        steps = 22
        for i in range(steps):
            if i % 2:
                continue
            draw.line([x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps,
                       x0 + (x1 - x0) * (i + 1) / steps, y0 + (y1 - y0) * (i + 1) / steps],
                      fill=color, width=2 * S)
    else:
        draw.line([x0, y0, x1, y1], fill=color, width=2 * S)
    angle = math.atan2(y1 - y0, x1 - x0)
    head = 9 * S
    for delta in (2.5, -2.5):
        draw.line([x1, y1, x1 - head * math.cos(angle + delta), y1 - head * math.sin(angle + delta)],
                  fill=color, width=2 * S)
    if label:
        draw.text(((x0 + x1) / 2 + label_offset[0] * S, (y0 + y1) / 2 + label_offset[1] * S),
                  label, font=font(9), fill=MUTED)


def architecture():
    img = canvas(960, 430)
    d = ImageDraw.Draw(img)
    d.text((30 * S, 22 * S), "MutiaraChat — three-tier deployment", font=font(19, True), fill=INK)

    entity(d, 40, 70, 250, "Presentation tier", [
        "Browser: HTML + CSS + JS",
        "index · announcements · detail",
        "map · feedback · tracking",
        "admin · login",
        "fetch() + X-CSRF-Token header",
        "No client-side data store",
    ], size=11, pad=14, fill=TEAL_LIGHT)

    entity(d, 350, 70, 290, "Application tier (Node.js)", [
        "node:http server, no framework",
        "Routing table + static files",
        "Session lookup (mc_sid cookie)",
        "CSRF double-submit verification",
        "Role guard: public / staff / admin",
        "Validation + scrypt hashing",
        "REST endpoints under /api",
    ], size=11, pad=14)

    entity(d, 700, 70, 220, "Data tier", [
        "SQLite, WAL mode",
        "users · sessions",
        "locations · announcements",
        "feedback · feedback_history",
        "audit_log",
        "Prepared statements only",
    ], size=11, pad=14, fill=(244, 247, 239))

    arrow(d, (290, 150), (350, 150), label="HTTPS / JSON", label_offset=(-30, -18))
    arrow(d, (350, 210), (290, 210), label="session cookie", label_offset=(-40, 6))
    arrow(d, (640, 170), (700, 170), label="SQL", label_offset=(-10, -18))

    d.text((40 * S, 360 * S),
           "Deployed as one container on Render / Railway / a university VM; TLS terminated by the platform.",
           font=font(10), fill=MUTED)
    finish(img, "fig_architecture.png")


def erd():
    img = canvas(940, 560)
    d = ImageDraw.Draw(img)
    d.text((30 * S, 20 * S), "Entity–relationship model (SQLite)", font=font(19, True), fill=INK)

    users = entity(d, 40, 70, 230, "users", ["PK id", "email (unique)", "name", "password_hash (scrypt)", "role: staff | admin", "created_at"])
    sessions = entity(d, 40, 300, 230, "sessions", ["PK id (random token)", "FK user_id → users.id", "csrf token", "created_at", "expires_at"])
    locations = entity(d, 330, 70, 230, "locations", ["PK id", "name", "area", "lat / lng", "note"])
    notices = entity(d, 330, 270, 250, "announcements", ["PK id", "title / type / area", "FK location_id", "start_date / end_date", "impact / access", "published flag", "FK created_by → users.id"])
    feedback = entity(d, 640, 70, 250, "feedback", ["PK id (public reference)", "title / category", "area / location", "description", "photo_name / photo_data", "status", "created_at"])
    history = entity(d, 640, 350, 250, "feedback_history", ["PK id", "FK feedback_id", "status", "note", "actor", "at"])
    entity(d, 330, 470, 230, "audit_log", ["PK id", "actor", "action", "target", "at"], fill=(250, 251, 250))

    arrow(d, (155, users[3] + 6), (155, 300 - 8), label="1 : n")
    arrow(d, (445, locations[3] + 6), (445, 270 - 8), label="1 : n")
    arrow(d, (765, feedback[3] + 6), (765, 350 - 8), label="1 : n")
    finish(img, "fig_erd.png")


def sitemap():
    img = canvas(940, 470)
    d = ImageDraw.Draw(img)
    d.text((30 * S, 20 * S), "Sitemap — public routes and the protected staff route", font=font(19, True), fill=INK)

    def node(x, y, title, sub, fill=PAPER):
        d.rounded_rectangle([x * S, y * S, (x + 190) * S, (y + 56) * S], radius=10 * S, outline=TEAL, width=2 * S, fill=fill)
        d.text((x * S + 10 * S, y * S + 9 * S), title, font=font(11, True), fill=INK)
        d.text((x * S + 10 * S, y * S + 29 * S), sub, font=font(9), fill=MUTED)

    node(370, 60, "Home", "index.html", TEAL_LIGHT)
    node(40, 190, "Announcements", "announcements.html")
    node(40, 290, "Notice detail", "announcement-detail.html")
    node(270, 190, "Impact map", "map.html")
    node(500, 190, "Submit feedback", "feedback.html")
    node(500, 290, "Receipt", "feedback-success.html")
    node(730, 190, "Track feedback", "tracking.html")
    node(270, 380, "Staff sign-in", "login.html")
    node(500, 380, "Admin workspace", "admin.html")

    for x in (135, 365, 595, 825):
        arrow(d, (465, 116), (x, 190), dashed=True)
    arrow(d, (135, 246), (135, 290))
    arrow(d, (595, 246), (595, 290))
    arrow(d, (460, 408), (498, 408), label="staff only", label_offset=(-52, -18))
    finish(img, "fig_sitemap.png")


def wireframes():
    img = canvas(960, 330)
    d = ImageDraw.Draw(img)
    d.text((30 * S, 16 * S), "Low-fidelity wireframes for the three new Part B screens", font=font(18, True), fill=INK)

    def frame(x, title, layout):
        w = 290
        d.rounded_rectangle([x * S, 60 * S, (x + w) * S, 300 * S], radius=10 * S, outline=LINE, width=2 * S, fill=(250, 251, 250))
        d.text((x * S + 12 * S, 70 * S), title, font=font(12, True), fill=INK)
        y = 95
        for kind in layout:
            if kind == "field":
                d.rectangle([(x + 14) * S, y * S, (x + w - 14) * S, (y + 22) * S], outline=LINE, width=S, fill=PAPER); y += 32
            elif kind == "button":
                d.rounded_rectangle([(x + 14) * S, y * S, (x + 118) * S, (y + 22) * S], radius=5 * S, fill=TEAL); y += 32
            elif kind == "card":
                d.rectangle([(x + 14) * S, y * S, (x + w - 14) * S, (y + 40) * S], outline=LINE, width=S, fill=PAPER)
                d.line([(x + 22) * S, (y + 12) * S, (x + 140) * S, (y + 12) * S], fill=(205, 219, 215), width=3 * S)
                d.line([(x + 22) * S, (y + 26) * S, (x + 210) * S, (y + 26) * S], fill=(226, 235, 232), width=2 * S)
                y += 48
            elif kind == "split":
                d.rectangle([(x + 14) * S, y * S, (x + 140) * S, (y + 110) * S], outline=LINE, width=S, fill=PAPER)
                d.rectangle([(x + 148) * S, y * S, (x + w - 14) * S, (y + 110) * S], outline=TEAL, width=S, fill=PAPER)
                y += 120

    frame(40, "Announcement list", ["field", "card", "card", "card"])
    frame(355, "Feedback submission", ["field", "field", "field", "button"])
    frame(670, "Admin queue + detail", ["field", "split", "button"])
    finish(img, "fig_wireframes.png")


def authflow():
    img = canvas(940, 300)
    d = ImageDraw.Draw(img)
    d.text((30 * S, 16 * S), "Sign-in and session check sequence", font=font(18, True), fill=INK)

    def step(x, title, lines):
        d.rounded_rectangle([x * S, 80 * S, (x + 200) * S, (80 + 90) * S], radius=10 * S, outline=TEAL, width=2 * S, fill=PAPER)
        d.text((x * S + 12 * S, 90 * S), title, font=font(12, True), fill=INK)
        yy = 114
        for line in lines:
            d.text((x * S + 12 * S, yy * S), line, font=font(9), fill=MUTED)
            yy += 15

    step(30, "1. Browser", ["POST /api/auth/login", "X-CSRF-Token header"])
    step(280, "2. Server", ["verify scrypt hash", "INSERT session row", "Set-Cookie: mc_sid"])
    step(530, "3. Later request", ["cookie → session lookup", "role guard", "CSRF on writes"])
    step(760, "4. Response", ["JSON data", "or 403 / redirect"])

    arrow(d, (230, 125), (280, 125))
    arrow(d, (480, 125), (530, 125))
    arrow(d, (730, 125), (760, 125))
    d.text((30 * S, 210 * S), "Sessions expire after 8 hours; logout deletes the row so a replay of the cookie fails.",
           font=font(10), fill=MUTED)
    finish(img, "fig_authflow.png")


architecture()
erd()
sitemap()
wireframes()
authflow()
