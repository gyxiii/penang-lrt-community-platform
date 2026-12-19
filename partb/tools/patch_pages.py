"""Point every page at the new API-backed scripts and refresh Part B wording."""
import os
import re

PUB = r"C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb\public"

PAGES = {
    "index.html": ["js/api.js", "js/app.js"],
    "announcements.html": ["js/api.js", "js/app.js"],
    "announcement-detail.html": ["js/api.js", "js/app.js"],
    "feedback.html": ["js/api.js", "js/app.js", "js/feedback-pages.js"],
    "feedback-success.html": ["js/api.js", "js/app.js", "js/feedback-pages.js"],
    "tracking.html": ["js/api.js", "js/app.js", "js/feedback-pages.js"],
    "admin.html": ["js/api.js", "js/app.js", "js/admin.js"],
}

TEXT_REPLACEMENTS = [
    ("Part A front-end simulation · Sample data for academic demonstration",
     "Part B full-stack demonstration · Sample data for academic demonstration"),
    ("Part A front-end simulation", "Part B full-stack demonstration"),
    ("Saved in this browser", "Stored in the project database"),
    ("Saved only in this browser.", "Saved to the project database."),
    ("Includes browser-local notices added on the impact map.", "Lists every published notice in the database."),
    ("Reports submitted on another browser or device do not appear here. Browser storage is not a shared database.",
     "Every signed-in staff member sees the same queue because reports are stored in the project database."),
    ("Part A front-end simulation</strong>", "Part B full-stack demonstration</strong>"),
]

for name, scripts in PAGES.items():
    path = os.path.join(PUB, name)
    with open(path, encoding="utf-8") as fh:
        html = fh.read()

    # drop every existing local script tag, then append the required set
    html = re.sub(r'\s*<script src="js/[^"]+" defer></script>', "", html)
    block = "\n".join(f'  <script src="{src}" defer></script>' for src in scripts)

    if "</head>" not in html:
        raise SystemExit(f"{name}: no </head>")
    html = html.replace("</head>", block + "\n</head>", 1)

    for old, new in TEXT_REPLACEMENTS:
        html = html.replace(old, new)

    with open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(html)
    print("patched", name, "->", ", ".join(scripts))
