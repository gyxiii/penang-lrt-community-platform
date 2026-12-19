"""Read the PDF outline and map heading titles to page numbers."""
import json
import re
import sys
sys.stdout.reconfigure(encoding="utf-8")

pdf_path = sys.argv[1]
out_path = sys.argv[2]

data = open(pdf_path, "rb").read()

# page objects, in file order: "N 0 obj ... /Type /Page"
page_objs = []
for m in re.finditer(rb"(\d+)\s+0\s+obj(.{0,400}?)/Type\s*/Page\b", data, re.S):
    if b"/Pages" in m.group(2)[:400]:
        continue
    page_objs.append(int(m.group(1)))

# keep the first occurrence order
seen = set()
ordered = []
for obj in page_objs:
    if obj not in seen:
        seen.add(obj)
        ordered.append(obj)
index_of = {obj: i + 1 for i, obj in enumerate(ordered)}
print("pages found:", len(ordered))

titles = {}
# outline items: << /Title (text) ... /Dest [ obj 0 R ... ] >>
for m in re.finditer(rb"/Title\s*(\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f]+>)(.{0,400}?)>>", data, re.S):
    raw_title = m.group(1)
    body = m.group(2)
    dest = re.search(rb"/Dest\s*\[\s*(\d+)\s+0\s+R", body)
    if not dest:
        dest = re.search(rb"/D\s*\[\s*(\d+)\s+0\s+R", body)
    if not dest:
        continue
    obj = int(dest.group(1))
    if raw_title.startswith(b"("):
        text = raw_title[1:-1]
        text = text.replace(b"\\(", b"(").replace(b"\\)", b")").replace(b"\\\\", b"\\")
        try:
            text = text.decode("utf-8")
        except UnicodeDecodeError:
            text = text.decode("latin-1")
    else:
        hexs = raw_title[1:-1].decode("ascii")
        if len(hexs) % 2:
            hexs += "0"
        try:
            text = bytes.fromhex(hexs).decode("utf-16-be")
        except Exception:
            continue
    if obj in index_of:
        clean = text.strip().replace("\ufeff", "").strip()
        titles[clean] = index_of[obj]

print("outline entries:", len(titles))
for k, v in list(titles.items())[:12]:
    print(f"  p{v:>3}  {k}")

json.dump(titles, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("written", out_path)
