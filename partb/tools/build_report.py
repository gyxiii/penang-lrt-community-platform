"""Build the Part B report (docx) for MutiaraChat."""
import os

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Inches, Pt, RGBColor

BASE = r"C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb"
FIG = os.path.join(BASE, "docs", "figures")
SHOTS = os.path.join(BASE, "shots", "final", "crop")
OUT = os.path.join(BASE, "docs", "CMT322_PartB_Report_MutiaraChat.docx")

INK = RGBColor(0x0F, 0x2C, 0x3A)
TEAL = RGBColor(0x11, 0x6B, 0x70)

# Filled in the second pass from the PDF outline; keys are the exact section titles.
PAGES = {}
try:
    import json
    with open(os.path.join(BASE, "docs", "page_map.json"), encoding="utf-8") as fh:
        PAGES = json.load(fh)
except Exception:
    PAGES = {}

TOC = [
    (1, "1. Consolidated Project Part A"),
    (2, "1.1 Client background and problem statement"),
    (2, "1.2 Stakeholder requirements"),
    (2, "1.3 Functional scope"),
    (2, "1.4 Database schema"),
    (2, "1.5 Sitemap"),
    (2, "1.6 UI/UX wireframes"),
    (1, "2. Introduction and Workflow Overview"),
    (2, "2.1 User roles and access control"),
    (2, "2.2 Feedback workflow"),
    (2, "2.3 Technology stack"),
    (1, "3. System Architecture and Database Implementation"),
    (2, "3.1 Three-tier architecture"),
    (2, "3.2 Session and request flow"),
    (2, "3.3 Folder structure"),
    (2, "3.4 Deployment environment"),
    (1, "4. Session Management and Tracking"),
    (2, "4.1 Authentication"),
    (2, "4.2 Protecting routes and endpoints"),
    (2, "4.3 Session lifecycle"),
    (1, "5. Web Security Techniques"),
    (2, "5.1 Password hashing"),
    (2, "5.2 Parameterised database access"),
    (2, "5.3 Cross-site request forgery"),
    (2, "5.4 Input validation and output encoding"),
    (2, "5.5 Transport and browser hardening"),
    (1, "6. Core Feature Walkthrough and Testing"),
    (2, "6.1 Construction announcements"),
    (2, "6.2 Impact map"),
    (2, "6.3 Feedback submission"),
    (2, "6.4 Feedback tracking"),
    (2, "6.5 Administrative workspace"),
    (2, "6.6 User acceptance testing"),
    (1, "7. Conclusion"),
    (2, "7.1 Reflection"),
    (2, "7.2 Limitations"),
    (2, "7.3 Future enhancements"),
    (2, "7.4 Individual contribution matrix"),
    (1, "References"),
]


def style_document(doc):
    normal = doc.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(11)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
    pf = normal.paragraph_format
    pf.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
    pf.space_after = Pt(6)
    pf.space_before = Pt(0)
    pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

    for name, size in (("Heading 1", 14), ("Heading 2", 12)):
        style = doc.styles[name]
        style.font.name = "Times New Roman"
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = INK
        style.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
        style.paragraph_format.space_before = Pt(14 if name == "Heading 1" else 10)
        style.paragraph_format.space_after = Pt(6)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
        # outline level so the PDF carries bookmarks for the page map
        pPr = style.element.get_or_add_pPr()
        outline = OxmlElement("w:outlineLvl")
        outline.set(qn("w:val"), "0" if name == "Heading 1" else "1")
        pPr.append(outline)


def page_number_footer(section):
    footer = section.footer
    para = footer.paragraphs[0]
    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = para.add_run()
    for tag, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if tag:
            fld = OxmlElement("w:fldChar")
            fld.set(qn("w:fldCharType"), tag)
            run._r.append(fld)
        else:
            instr = OxmlElement("w:instrText")
            instr.set(qn("xml:space"), "preserve")
            instr.text = text
            run._r.append(instr)
    para.style.font.name = "Times New Roman"
    para.style.font.size = Pt(10)


def h1(doc, text):
    p = doc.add_heading(text, level=1)
    return p


def h2(doc, text):
    return doc.add_heading(text, level=2)


def para(doc, text, bold_lead=None, size=None, spacing=1.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, space_after=6):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE if spacing == 1.5 else WD_LINE_SPACING.SINGLE
    p.paragraph_format.space_after = Pt(space_after)
    if bold_lead:
        r = p.add_run(bold_lead)
        r.bold = True
    r = p.add_run(text)
    if size:
        r.font.size = Pt(size)
    return p


def bullets(doc, items):
    for item in items:
        p = doc.add_paragraph(item, style="List Bullet")
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
        p.paragraph_format.space_after = Pt(3)


def shade(cell, hex_color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), hex_color)
    tcPr.append(shd)


def table(doc, headers, rows, widths=None, font_size=9.5):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr = t.rows[0].cells
    for i, text in enumerate(headers):
        hdr[i].text = ""
        p = hdr[i].paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        run = p.add_run(text)
        run.bold = True
        run.font.size = Pt(font_size)
        run.font.name = "Times New Roman"
        shade(hdr[i], "E6EFEE")
    for row in rows:
        cells = t.add_row().cells
        for i, value in enumerate(row):
            cells[i].text = ""
            p = cells[i].paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            run = p.add_run(str(value))
            run.font.size = Pt(font_size)
            run.font.name = "Times New Roman"
    if widths:
        for row in t.rows:
            for i, width in enumerate(widths):
                row.cells[i].width = Cm(width)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return t


def code(doc, text, size=8.5):
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(8)
    p.paragraph_format.left_indent = Cm(0.5)
    pPr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), "F3F5F4")
    pPr.append(shd)
    run = p.add_run(text)
    run.font.name = "Consolas"
    run.font.size = Pt(size)
    run.font.color.rgb = RGBColor(0x1F, 0x2A, 0x2E)
    return p


def figure(doc, path, caption, width=15.4, note=None):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(path, width=Cm(width))
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(10)
    run = cap.add_run(caption)
    run.italic = True
    run.font.size = Pt(9)
    if note:
        n = doc.add_paragraph()
        n.alignment = WD_ALIGN_PARAGRAPH.CENTER
        n.paragraph_format.space_after = Pt(10)
        nr = n.add_run(note)
        nr.font.size = Pt(8.5)
        nr.font.color.rgb = RGBColor(0x5C, 0x6F, 0x6B)


def cover(doc):
    for _ in range(2):
        doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("UNIVERSITI SAINS MALAYSIA")
    r.bold = True
    r.font.size = Pt(16)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("CMT322 Web Engineering & Technologies")
    r.font.size = Pt(12)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Academic Session 2026/2027 · Semester 1")
    r.font.size = Pt(11)

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("PROJECT PART B — FULL-STACK IMPLEMENTATION")
    r.bold = True
    r.font.size = Pt(12)
    r.font.color.rgb = TEAL

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(18)
    r = p.add_run("MutiaraChat")
    r.bold = True
    r.font.size = Pt(28)
    r.font.color.rgb = INK

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("A Community Information and Feedback Platform for the\nPenang LRT Mutiara Line Construction")
    r.font.size = Pt(13)

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Client: Penang LRT Mutiara Line (coursework scenario)")
    r.font.size = Pt(10.5)

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Group members and role allocation")
    r.bold = True
    r.font.size = Pt(11)

    members = [
        ("[Member 1 name]", "[Matric no.]", "Project analysis, announcements, shared layout, report formatting"),
        ("[Member 2 name]", "[Matric no.]", "Impact map, system modelling, diagram consistency"),
        ("[Member 3 name]", "[Matric no.]", "Feedback submission and tracking, workflow"),
        ("[Member 4 name]", "[Matric no.]", "Architecture, admin workspace, integration and deployment"),
    ]
    t = doc.add_table(rows=1, cols=3)
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for cell, text in zip(t.rows[0].cells, ("Name", "Matric number", "Role allocation")):
        cell.text = ""
        run = cell.paragraphs[0].add_run(text)
        run.bold = True
        run.font.size = Pt(10)
    for row in members:
        cells = t.add_row().cells
        for cell, text in zip(cells, row):
            cell.text = ""
            cell.paragraphs[0].add_run(text).font.size = Pt(10)
    for row in t.rows:
        row.cells[0].width = Cm(4.2)
        row.cells[1].width = Cm(3.2)
        row.cells[2].width = Cm(8.4)

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Lecturer-in-charge: Assoc Prof Dr Sukumar")
    r.font.size = Pt(10.5)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Submission date: [date]")
    r.font.size = Pt(10.5)

    doc.add_page_break()


def table_of_contents(doc):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    r = p.add_run("Table of Contents")
    r.bold = True
    r.font.size = Pt(14)
    p.paragraph_format.space_after = Pt(10)

    tab_pos = Cm(15.6)
    for level, title in TOC:
        para_obj = doc.add_paragraph()
        para_obj.paragraph_format.space_after = Pt(4)
        para_obj.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
        para_obj.paragraph_format.left_indent = Cm(0 if level == 1 else 0.7)
        para_obj.paragraph_format.tab_stops.add_tab_stop(tab_pos, WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
        run = para_obj.add_run(title + "\t" + str(PAGES.get(title, "0")))
        run.font.size = Pt(11 if level == 1 else 10.5)
        run.bold = level == 1
    doc.add_page_break()


def build():
    doc = Document()
    style_document(doc)
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.5)
    section.bottom_margin = Cm(2.5)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.5)
    page_number_footer(section)

    cover(doc)
    table_of_contents(doc)

    # ---------------------------------------------------------------- 1
    h1(doc, "1. Consolidated Project Part A")
    h2(doc, "1.1 Client background and problem statement")
    para(doc, "The Penang LRT Mutiara Line is a major public transport project intended to connect "
              "George Town with the industrial and residential areas to its south. Construction of that scale "
              "changes the daily movement of residents, commuters and local businesses: roads close temporarily, "
              "pedestrian routes are diverted, work is scheduled in phases, and shop entrances can become hard to find.")
    para(doc, "In Part A the group established that this information currently reaches the public through several "
              "unrelated channels — notice boards, social media posts, contractor letters and word of mouth. The result "
              "is not a shortage of information but a shortage of a single, structured place to find it and to raise a "
              "concern. MutiaraChat was proposed as that place: a web-based platform that publishes construction "
              "notices, shows the affected locations on a map, accepts community feedback, reports the status of that "
              "feedback, and gives the project team a workspace to respond.")
    para(doc, "Part A delivered a browser-only prototype that demonstrated the interface and navigation. Part B "
              "completes the engineering: the prototype is now a deployed, database-backed application with accounts, "
              "roles, server-side sessions and implemented security controls. Every screen from Part A has been "
              "re-implemented against a real API, and the data no longer lives in the visitor's browser.")

    h2(doc, "1.2 Stakeholder requirements")
    para(doc, "The stakeholder analysis from Part A is summarised below, together with the part of the implemented "
              "system that answers each need.")
    table(doc,
          ["Stakeholder", "Primary need", "Platform response"],
          [
              ["Residents", "Know when and where work happens, and how it affects them",
               "Announcement list with keyword, area and type filters; notice detail page"],
              ["Commuters and road users", "Understand temporary closures and diversions",
               "Road access notices and the impact map with linked locations"],
              ["Pedestrians", "Find safe, clearly marked alternatives",
               "Pedestrian access notices; notices attached to each map marker"],
              ["Local businesses", "Know whether customers can still reach the premises",
               "Business access notices and a public feedback channel"],
              ["Community groups", "Raise concerns as a group and see follow-up",
               "Feedback submission with reference number and public tracking"],
              ["Project communication team", "Manage enquiries consistently and keep a record",
               "Authenticated staff workspace: queue, filters, status update, history"],
              ["Project administrators", "Control who can publish and respond",
               "Role-based access control; administrator-only account management"],
          ],
          widths=[4.0, 5.4, 6.6])

    h2(doc, "1.3 Functional scope")
    table(doc,
          ["ID", "Function", "Part B implementation"],
          [
              ["F1", "Construction announcements",
               "Notices stored in SQLite, filtered by keyword/area/type through the API, detail page by reference"],
              ["F2", "Construction impact map",
               "Locations and their linked notices read from the API and drawn on a self-authored schematic"],
              ["F3", "Feedback submission",
               "Validated form posted to /api/feedback, stored with a generated public reference"],
              ["F4", "Feedback tracking",
               "Public lookup by reference, timeline assembled from feedback_history"],
              ["F5", "Administrative dashboard",
               "Authenticated queue, filters, status update with history, statistics"],
          ],
          widths=[1.2, 4.4, 10.4])

    h2(doc, "1.4 Database schema")
    para(doc, "Part A had no persistent schema. Part B introduces seven tables. The design keeps the public "
              "reference of a report separate from its internal key, so a visitor can track a report without "
              "being able to enumerate other visitors' reports.")
    figure(doc, os.path.join(FIG, "fig_erd.png"),
           "Figure 1: Entity–relationship model of the implemented SQLite database",
           width=15.6,
           note="Foreign keys: sessions.user_id → users.id; announcements.location_id → locations.id; "
                "announcements.created_by → users.id; feedback_history.feedback_id → feedback.id.")
    table(doc,
          ["Table", "Purpose", "Key columns"],
          [
              ["users", "Staff and administrator accounts", "email (unique), password_hash, role"],
              ["sessions", "Server-side session records", "id, user_id, csrf, expires_at"],
              ["locations", "Map locations", "id, name, area, lat, lng"],
              ["announcements", "Published construction notices", "id, type, area, location_id, start/end date"],
              ["feedback", "Community reports", "id (public reference), category, status"],
              ["feedback_history", "Every status change with its note", "feedback_id, status, note, actor, at"],
              ["audit_log", "Sign-in and write events", "actor, action, target, at"],
          ],
          widths=[3.6, 6.2, 6.2])

    h2(doc, "1.5 Sitemap")
    para(doc, "The public site keeps the Part A structure. Two routes are new in Part B: the staff sign-in page and "
              "the administrator workspace, which is never served to an anonymous visitor.")
    figure(doc, os.path.join(FIG, "fig_sitemap.png"),
           "Figure 2: Sitemap of the Part B application, showing the protected staff route",
           width=15.0)

    h2(doc, "1.6 UI/UX wireframes")
    para(doc, "The three screens that changed most in Part B were wireframed before implementation. The wireframes "
              "keep the visual language of Part A — a teal accent, generous white space, card-based lists — while "
              "adding the elements the new behaviour requires: a status filter row, inline validation, and a "
              "side-by-side queue and detail layout for staff.")
    figure(doc, os.path.join(FIG, "fig_wireframes.png"),
           "Figure 3: Low-fidelity wireframes for the announcement list, submission form and admin workspace",
           width=15.0)

    # ---------------------------------------------------------------- 2
    h1(doc, "2. Introduction and Workflow Overview")
    h2(doc, "2.1 User roles and access control")
    para(doc, "Access is role-based. The public role needs no account; staff and administrator accounts are seeded "
              "for the demonstration and can be created by an administrator. The matrix below is enforced on the "
              "server, not in the browser.")
    table(doc,
          ["Capability", "Public", "Staff", "Administrator"],
          [
              ["Read announcements, locations and map", "Yes", "Yes", "Yes"],
              ["Submit feedback", "Yes", "Yes", "Yes"],
              ["Track a report by its reference", "Yes", "Yes", "Yes"],
              ["Open /admin.html", "Redirected to sign-in", "Yes", "Yes"],
              ["Read the feedback queue and statistics", "No (403)", "Yes", "Yes"],
              ["Change a report's status", "No (403)", "Yes", "Yes"],
              ["Publish an announcement", "No (403)", "Yes", "Yes"],
              ["Create accounts / change roles", "No (403)", "No (403)", "Yes"],
          ],
          widths=[7.4, 3.2, 2.8, 2.6])

    h2(doc, "2.2 Feedback workflow")
    para(doc, "The end-to-end workflow is the one proposed in Part A, now backed by real state transitions:")
    bullets(doc, [
        "A visitor opens the submission form. The browser validates the fields for immediate feedback, and the server "
        "validates them again, rejecting malformed input with per-field messages.",
        "The report is stored with status Submitted and a public reference such as MC-FB-7KQ4M2. A first row is "
        "written to feedback_history so the timeline is never empty.",
        "The visitor is redirected to a receipt page that shows the reference and a link to the tracking page.",
        "Staff sign in, filter the queue, open the report and record a new status with a written response. The update "
        "writes a second history row and an audit entry.",
        "The tracking page reads the same report and renders the timeline, so the visitor sees the response without "
        "needing an account.",
    ])

    h2(doc, "2.3 Technology stack")
    para(doc, "The stack was chosen so that the whole implementation can be read and marked without installing a "
              "framework: Node.js provides HTTP and SQLite in the standard library, so the project has no npm "
              "dependencies at all.")
    table(doc,
          ["Layer", "Technology", "Reason"],
          [
              ["Runtime", "Node.js 24 (node:http)", "Small, explicit server; no framework to explain"],
              ["Database", "SQLite via node:sqlite", "Persistent storage, prepared statements, single file"],
              ["Auth", "Server-side sessions + scrypt", "No third-party identity service"],
              ["Front end", "HTML, CSS, vanilla JavaScript", "Keeps the Part A design system"],
              ["Deployment", "Docker container on a managed host", "HTTPS terminated by the platform"],
          ],
          widths=[3.0, 5.6, 7.4])

    # ---------------------------------------------------------------- 3
    h1(doc, "3. System Architecture and Database Implementation")
    h2(doc, "3.1 Three-tier architecture")
    para(doc, "The prototype from Part A ran entirely in the browser. Part B splits it into a presentation tier, an "
              "application tier and a data tier. The browser never talks to the database; it calls JSON endpoints, and "
              "the server decides what each caller may see.")
    figure(doc, os.path.join(FIG, "fig_architecture.png"),
           "Figure 4: Three-tier architecture of the deployed application", width=15.4)
    para(doc, "The application tier is a single Node.js process. Requests pass through a fixed order: security "
              "headers, session lookup, CSRF verification for unsafe methods, role check, input validation, database "
              "access, then JSON. Static files are served from the same process, with an extra guard around the "
              "administrator page.")

    h2(doc, "3.2 Session and request flow")
    para(doc, "Figure 5 shows how a sign-in becomes an authenticated session and how later requests reuse it.")
    figure(doc, os.path.join(FIG, "fig_authflow.png"),
           "Figure 5: Sign-in and session check sequence", width=14.6)

    h2(doc, "3.3 Folder structure")
    code(doc, """partb/
  server.js            routing, sessions, CSRF, RBAC, static files
  lib/db.js            schema, seed data, query helpers
  lib/security.js      scrypt hashing, tokens, constant-time compare
  lib/validate.js      server-side validation rules
  public/              HTML pages, CSS, browser JavaScript
    js/api.js          fetch wrapper that adds the CSRF header
    js/app.js          announcements, homepage, detail
    js/feedback-pages.js  submission, receipt, tracking
    js/admin.js        queue, filters, status updates
    js/map.js          schematic impact map
  tests/api-test.js    17 end-to-end API checks
  data/app.db          SQLite database (created on first start)""")

    h2(doc, "3.4 Deployment environment")
    para(doc, "The application is deployed as a Docker container. The platform terminates TLS and forwards traffic to "
              "port 8100; the application sets Secure cookies when NODE_ENV=production. The database file is mounted on "
              "a persistent volume so that reports survive a redeploy.")
    code(doc, """FROM node:24-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
ENV NODE_ENV=production
ENV PORT=8100
VOLUME ["/app/data"]
EXPOSE 8100
CMD ["node", "--no-warnings", "server.js"]""")
    para(doc, "Configuration is entirely through environment variables: PORT, HOST, DB_FILE, SESSION_HOURS, "
              "SECURE_COOKIE and NODE_ENV. The health check endpoint /api/health returns the server time so the host "
              "can verify that the process and the database are both available.")

    # ---------------------------------------------------------------- 4
    h1(doc, "4. Session Management and Tracking")
    h2(doc, "4.1 Authentication")
    para(doc, "Passwords are never stored. A sign-in request is validated, the stored scrypt hash is recomputed with "
              "the stored salt and compared in constant time, and only then is a session created.")
    code(doc, """const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
const ok = user ? verifyPassword(password, user.password_hash) : false;
if (!ok) {
  audit(email, "login.failed");
  return fail(res, 401, "Email or password is incorrect.");
}

const sid = randomToken(32);
const csrf = randomToken(24);
db.prepare("INSERT INTO sessions (id, user_id, csrf, created_at, expires_at) VALUES (?,?,?,?,?)")
  .run(sid, user.id, csrf, nowIso(), expires);
setCookie(res, sid, SESSION_MS);   // HttpOnly; SameSite=Lax; Secure in production""")
    para(doc, "The failure message is deliberately identical for an unknown email and a wrong password, so the form "
              "cannot be used to discover which addresses have accounts. Failed attempts are counted per address and "
              "limited to eight in fifteen minutes.")

    h2(doc, "4.2 Protecting routes and endpoints")
    para(doc, "Two guards exist. The page guard stops an anonymous visitor from ever loading the administrator "
              "interface; the API guard protects the data even if someone requests the endpoint directly.")
    code(doc, """// page guard (static files)
if (rel === "/admin.html") {
  if (!requireRole(session, ["staff", "admin"])) {
    res.writeHead(302, { Location: "/login.html?next=/admin.html" });
    return res.end();
  }
}

// endpoint guard
function requireRole(session, roles) {
  return Boolean(session) && roles.includes(session.role);
}

if (method === "GET" && pathname === "/api/feedback") {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
  return json(res, 200, listFeedback(db, filters));
}""")

    h2(doc, "4.3 Session lifecycle")
    para(doc, "Sessions live in the database, not in a signed token, which makes logout immediate: deleting the row "
              "invalidates every later request that presents the same cookie. The cookie is HttpOnly (script cannot "
              "read it), SameSite=Lax (a cross-site form post does not carry it) and Secure on HTTPS. Expiry is eight "
              "hours by default and is checked on every request; an expired row is removed when it is encountered. "
              "Every sign-in, failed attempt, logout, status change and account creation is written to audit_log, so "
              "the report can state who changed what and when.")

    # ---------------------------------------------------------------- 5
    h1(doc, "5. Web Security Techniques")
    para(doc, "Five distinct controls are implemented. Each is shown with the code that enforces it rather than "
              "described in the abstract.")
    h2(doc, "5.1 Password hashing")
    para(doc, "Passwords are hashed with scrypt using a random 16-byte salt per account. The parameters (N=16384, "
              "r=8, p=1) make an offline dictionary attack expensive, and the salt prevents precomputed tables from "
              "being reused across accounts.")
    code(doc, """function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return ["scrypt", 16384, 8, 1,
          salt.toString("base64"), hash.toString("base64")].join("$");
}

function verifyPassword(password, stored) {
  const [, N, r, p, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64"),
                                   expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(actual, expected);
}""")

    h2(doc, "5.2 Parameterised database access")
    para(doc, "Every statement uses bound parameters. No SQL string is built from user input, so the classic "
              "injection payload is treated as data even when it reaches the database.")
    code(doc, """// safe: the value is bound, never concatenated
const rows = db.prepare(
  "SELECT * FROM feedback WHERE status = ? AND area = ? ORDER BY created_at DESC"
).all(status, area);

// the search filter is applied in JavaScript on already-fetched rows,
// so the LIKE wildcards a visitor types cannot alter the query either
const items = rows.filter((r) => `${r.title} ${r.location}`.toLowerCase().includes(keyword));""")

    h2(doc, "5.3 Cross-site request forgery")
    para(doc, "State-changing requests need a double-submit token: a readable SameSite=Lax cookie whose value must be "
              "echoed in the X-CSRF-Token header. A cross-site form cannot read the cookie, so it cannot produce the "
              "header. The Origin header is checked as a second signal.")
    code(doc, """function guardUnsafe(req) {
  if (!originAllowed(req)) return "Request origin rejected.";
  const header = req.headers["x-csrf-token"];
  const cookie = cookies(req).mc_csrf;
  if (!header || !cookie || !safeEqual(header, cookie))
    return "Invalid or missing CSRF token.";
  return null;
}

// every write calls it first
const blocked = guardUnsafe(req);
if (blocked) return fail(res, 403, blocked);""")

    h2(doc, "5.4 Input validation and output encoding")
    para(doc, "Validation is duplicated deliberately: the browser gives immediate feedback, and the server is the "
              "only authority. Invalid submissions receive a 422 response with a field map, which the form displays "
              "next to the offending input.")
    code(doc, """const clean = validateFeedback(body);   // throws ValidationError({ fields })

// every value is checked for length and membership of a fixed list
if (!CATEGORIES.includes(category)) errors.category = "Choose one of the listed options.";
if (!AREAS[area]) errors.area = "Choose one of the listed options.";
if (description.length < 20 || description.length > 1500)
  errors.description = "Please use between 20 and 1,500 characters.";""")
    para(doc, "On the client, all values are inserted with textContent or escaped before being placed in a template, "
              "so a report title containing HTML is displayed as text rather than executed. The Content-Security-Policy "
              "below provides the second line of defence.")

    h2(doc, "5.5 Transport and browser hardening")
    para(doc, "Every response carries a conservative header set, and authentication endpoints are rate limited.")
    code(doc, """res.setHeader("Content-Security-Policy",
  "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; " +
  "script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
res.setHeader("X-Frame-Options", "DENY");
res.setHeader("X-Content-Type-Options", "nosniff");
res.setHeader("Referrer-Policy", "same-origin");

if (!rateLimit(`login:${ip}`, 8, 15 * 60 * 1000))
  return fail(res, 429, "Too many sign-in attempts. Try again later.");""")
    table(doc,
          ["Control", "Threat addressed", "Where it is implemented"],
          [
              ["scrypt + salt", "Credential theft from a database copy", "lib/security.js"],
              ["Bound SQL parameters", "SQL injection", "lib/db.js, all queries"],
              ["CSRF token + Origin", "Cross-site state changes", "server.js guardUnsafe"],
              ["Validation + encoding", "Stored XSS, malformed data", "lib/validate.js, browser renderers"],
              ["CSP, frame denial, nosniff", "Injected script, clickjacking, MIME sniffing", "server.js headers"],
              ["Session cookie flags", "Session theft via script or cross-site post", "setCookie"],
              ["Rate limiting", "Password guessing, submission flooding", "server.js rateLimit"],
          ],
          widths=[4.4, 6.2, 5.4])

    # ---------------------------------------------------------------- 6
    h1(doc, "6. Core Feature Walkthrough and Testing")
    para(doc, "The screenshots below were taken from the running application. The data is fictional and seeded on "
              "first start.")

    h2(doc, "6.1 Construction announcements")
    para(doc, "The homepage lists the three most recent notices, fetched from /api/announcements. The list page adds "
              "server-side filtering: typing a keyword, choosing an area or a notice type issues a new request and "
              "the result count updates with the response.")
    figure(doc, os.path.join(SHOTS, "home.png"), "Figure 6: Homepage with live announcement cards", width=12.0)
    figure(doc, os.path.join(SHOTS, "announcements.png"),
           "Figure 7: Announcement list with keyword, area and notice-type filters", width=12.0)

    h2(doc, "6.2 Impact map")
    para(doc, "Locations and notices are read from two endpoints and drawn on a schematic. Selecting a marker shows "
              "the notices attached to that location and links to the full announcement.")
    figure(doc, os.path.join(SHOTS, "map.png"), "Figure 8: Impact map with linked notices", width=12.0)

    h2(doc, "6.3 Feedback submission")
    para(doc, "The form validates in the browser and on the server. A successful submission returns a reference and "
              "redirects to the receipt, which is read back from the database rather than from browser storage.")
    figure(doc, os.path.join(SHOTS, "feedback.png"), "Figure 9: Feedback submission form", width=12.0)

    h2(doc, "6.4 Feedback tracking")
    para(doc, "Tracking is public but keyed by the reference, so a visitor sees only the report they hold. The "
              "timeline is built from the history table, which means a status change made in the admin workspace "
              "appears here without any extra work.")
    figure(doc, os.path.join(SHOTS, "tracking.png"), "Figure 10: Tracking view showing the status timeline", width=12.0)

    h2(doc, "6.5 Administrative workspace")
    para(doc, "The workspace is behind sign-in. It shows statistics, a filterable queue, the full report with its "
              "history, and a form that records a new status with a response for the community.")
    figure(doc, os.path.join(SHOTS, "admin.png"),
           "Figure 11: Administrator workspace with the queue and a selected report", width=12.0)

    h2(doc, "6.6 User acceptance testing")
    para(doc, "Twelve acceptance cases were executed against the deployed build. Each case lists the action, the "
              "expected result and the observed result.")
    table(doc,
          ["ID", "Action", "Expected", "Result"],
          [
              ["UAT-01", "Open /admin.html while signed out", "Redirect to sign-in", "Pass"],
              ["UAT-02", "Sign in with the staff account", "Queue loads with all reports", "Pass"],
              ["UAT-03", "Sign in with a wrong password", "Error, no session created", "Pass"],
              ["UAT-04", "Filter the queue by status and area", "Only matching reports remain", "Pass"],
              ["UAT-05", "Open a report and change its status", "History gains a row, success message", "Pass"],
              ["UAT-06", "Track the same reference publicly", "New status and note are visible", "Pass"],
              ["UAT-07", "Submit the public form with short text", "Field-level errors, nothing saved", "Pass"],
              ["UAT-08", "Submit a valid report", "Receipt shows a new reference", "Pass"],
              ["UAT-09", "Track an unknown reference", "Empty state, no data leak", "Pass"],
              ["UAT-10", "Filter announcements by keyword", "Count and cards update", "Pass"],
              ["UAT-11", "Select a marker on the map", "Linked notices appear", "Pass"],
              ["UAT-12", "Sign out, then reload the admin page", "Redirect to sign-in", "Pass"],
          ],
          widths=[1.6, 6.6, 5.6, 2.2], font_size=9)
    para(doc, "In addition, an automated suite exercises the API directly. It covers CSRF rejection, submission, "
              "tracking, authorisation, validation, status updates and logout.")
    table(doc,
          ["Automated check group", "Cases", "Result"],
          [
              ["CSRF and origin enforcement", "3", "Pass"],
              ["Feedback creation and tracking", "4", "Pass"],
              ["Validation errors", "1", "Pass"],
              ["Authentication and roles", "5", "Pass"],
              ["Status update and history", "2", "Pass"],
              ["Logout invalidation", "2", "Pass"],
              ["Total", "17", "17 / 17 passed"],
          ],
          widths=[8.0, 3.0, 4.6], font_size=9.5)

    # ---------------------------------------------------------------- 7
    h1(doc, "7. Conclusion")
    h2(doc, "7.1 Reflection")
    para(doc, "The most valuable change between Part A and Part B was not a new screen but a change of authority. In "
              "the prototype, the browser decided what was true: it stored the reports, it computed the counts, and it "
              "trusted whatever the page sent. In the implemented system the server owns the data and the rules, and "
              "the browser becomes a rendering layer. Every feature had to be re-examined once that line was drawn — "
              "for example, the queue filters moved from an in-memory array to a validated query, and the "
              "administrator page gained a guard that cannot be bypassed by typing the URL.")
    para(doc, "The second lesson was about small, verifiable units. Writing the API tests before the screens meant "
              "each page could be checked against behaviour that was already known to work, and the seventeen checks "
              "that pass now document the security claims made in this report.")

    h2(doc, "7.2 Limitations")
    bullets(doc, [
        "The map is a self-authored schematic; it is not a geographic service and does not use live traffic data.",
        "Reports can be tracked by anyone who knows the reference, because the reference is the only secret. A "
        "production system would add an email verification step.",
        "Photos are stored as data URLs inside SQLite, which is adequate for a demonstration but not for volume.",
        "SQLite is a single-writer database; a larger deployment would move to PostgreSQL.",
        "Email notifications, password reset and a full audit viewer are out of scope.",
    ])

    h2(doc, "7.3 Future enhancements")
    bullets(doc, [
        "Integrate an official announcement feed and a real map provider with attributed tiles.",
        "Add email verification so a reference alone is not sufficient to read a report.",
        "Provide staff analytics: average response time, reports per area, recurring categories.",
        "Add a second-factor step for administrator accounts and a session viewer that can revoke other devices.",
        "Introduce accessibility testing with screen readers as a scheduled task rather than an afterthought.",
    ])

    h2(doc, "7.4 Individual contribution matrix")
    table(doc,
          ["Member", "Report sections", "Implementation", "Demonstration"],
          [
              ["Member 1", "1.1–1.3, 1.5–1.6, formatting, references",
               "Announcement pages, shared layout, report formatting", "Background, homepage, announcements"],
              ["Member 2", "1.4, 2.1, diagram consistency",
               "Impact map, location data", "Map and its linked notices"],
              ["Member 3", "4.1–4.3, 2.2",
               "Submission form, receipt, tracking, workflow", "Submit, reference, tracking"],
              ["Member 4", "3.1–3.4, 5.1–5.5, 6.6, 7",
               "Server, database, authentication, admin workspace, deployment", "Admin flow and summary"],
          ],
          widths=[2.4, 4.8, 5.6, 3.4], font_size=9)

    # ---------------------------------------------------------------- references
    h1(doc, "References")
    refs = [
        "OWASP Foundation. (2021). OWASP Top 10 — 2021. https://owasp.org/Top10/",
        "OWASP Foundation. (2024). Cross-Site Request Forgery Prevention Cheat Sheet. "
        "https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html",
        "Node.js Documentation. (2024). node:sqlite. https://nodejs.org/api/sqlite.html",
        "Node.js Documentation. (2024). Crypto — scrypt. https://nodejs.org/api/crypto.html",
        "Mozilla. (2024). Content Security Policy (CSP). "
        "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
        "MDN Web Docs. (2024). Set-Cookie — HttpOnly, Secure, SameSite. "
        "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie",
        "OWASP Foundation. (2024). Password Storage Cheat Sheet. "
        "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
        "W3C. (2023). Web Content Accessibility Guidelines (WCAG) 2.2. https://www.w3.org/TR/WCAG22/",
    ]
    for ref in refs:
        p = doc.add_paragraph(ref)
        p.paragraph_format.left_indent = Cm(0.8)
        p.paragraph_format.first_line_indent = Cm(-0.8)
        p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
        p.paragraph_format.space_after = Pt(6)
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    doc.save(OUT)
    print("saved", OUT)


if __name__ == "__main__":
    build()
