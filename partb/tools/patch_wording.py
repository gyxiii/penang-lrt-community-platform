"""Replace the remaining browser-storage wording with the Part B behaviour."""
import os

PUB = r"C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb\public"

REPLACEMENTS = {
    "admin.html": [
        ("Review the community feedback saved in this browser, filter the queue, and record a sample status update that the public tracking page can immediately see.",
         "Review the community feedback stored in the project database, filter the queue, and record a status update that the public tracking page shows immediately."),
        ("No account, server or database is used. Reports and status updates stay in this browser only, and every response you record is fictional demonstration content.",
         "Staff sign-in is required and every change is written to the project database. This is a coursework demonstration, so all reports and responses are fictional."),
    ],
    "feedback-success.html": [
        ("Use the tracking page to view the report and its timeline. This prototype keeps reports on this browser only; no report has been sent to a real project team.",
         "Use the tracking page to view the report and its timeline. The report is stored in the project database for this coursework demonstration; no report has been sent to a real project team."),
    ],
    "feedback.html": [
        ("Prototype only. Your report is saved in this browser and is not sent to an actual project team.",
         "Coursework demonstration. Your report is stored in the project database and is not sent to an actual project team."),
    ],
}

for name, pairs in REPLACEMENTS.items():
    path = os.path.join(PUB, name)
    with open(path, encoding="utf-8") as fh:
        html = fh.read()
    for old, new in pairs:
        if old not in html:
            print("  MISS", name, old[:50])
            continue
        html = html.replace(old, new)
    with open(path, "w", encoding="utf-8", newline="") as fh:
        fh.write(html)
    print("updated", name)
