#!/usr/bin/env python3
"""Regenerates anonymized Moodle 4.5 / Adaptable HTML fixtures for extension tests.

The local stand must be running and seeded (make up). The script logs in as
the test student, starts attempts on both test quizzes, saves sanitized question
markup to extension/tests/fixtures/moodle-4.5/ and finishes the attempts.

Usage:
    python scripts/make_fixtures.py
"""

import http.cookiejar
import json
import os
import re
import sys
import urllib.parse
import urllib.request

BASE = os.environ.get("MOODLE_URL", "http://127.0.0.1:8000").rstrip("/")
USER = os.environ.get("MOODLE_STUDENT", "student")
PASSWORD = os.environ.get("MOODLE_STUDENT_PASSWORD", "Student123!")
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "extension", "tests", "fixtures", "moodle-4.5")

TYPE_NAMES = [
    "multichoice-single",
    "multichoice-multi",
    "multichoice-images",
    "truefalse",
    "shortanswer",
    "matching",
    "essay",
    "numerical",
]


class Session:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def get(self, path):
        with self.opener.open(BASE + path) as response:
            return response.geturl(), response.read().decode("utf-8", "replace")

    def post(self, path, data):
        encoded = urllib.parse.urlencode(data).encode()
        with self.opener.open(BASE + path, encoded) as response:
            return response.geturl(), response.read().decode("utf-8", "replace")


def sanitize(html):
    html = re.sub(r"<script\b.*?</script>", "", html, flags=re.S | re.I)
    html = re.sub(r"<style\b.*?</style>", "", html, flags=re.S | re.I)
    html = re.sub(r'(name="sesskey" value=")[^"]*(")', r"\1SANITIZED\2", html)
    html = re.sub(r"sesskey=[^&\"']*", "sesskey=SANITIZED", html)
    html = re.sub(r'value="qaid=[^"]*"', 'value="SANITIZED"', html)
    html = re.sub(r'id="question-\d+-(\d+)"', r'id="question-123-\1"', html)
    html = re.sub(r'(name="q)\d+(:\d+_)', r"\g<1>123\g<2>", html)
    html = re.sub(r"(q)\d+(:\d+_)", r"\g<1>123\g<2>", html)
    html = re.sub(r"attempt=\d+", "attempt=123", html)
    html = re.sub(r'(<input type="hidden" name="attempt" value=")\d+(")', r"\g<1>123\g<2>", html)
    return html


def extract_form(page_html):
    match = re.search(r'<form[^>]*id="responseform"[^>]*>(.*?)</form>', page_html, re.S)
    return match.group(1) if match else None


def body_attrs(page_html):
    match = re.search(r"<body([^>]*)>", page_html)
    return match.group(1).strip() if match else 'id="page-mod-quiz-attempt"'


def write_fixture(name, body, form_html):
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\">")
        handle.write("<title>Moodle Solver fixture</title></head>\n")
        handle.write(f"<body {body}>\n")
        handle.write('<form id="responseform" method="post" action="http://127.0.0.1:8000/mod/quiz/processattempt.php?cmid=1">\n')
        handle.write(sanitize(form_html))
        handle.write("\n</form>\n</body>\n</html>\n")
    print("wrote", os.path.basename(path))


def find_course_id(session):
    _, html = session.get("/course/index.php?mycourses=1")
    match = re.search(r'/course/view\.php\?id=(\d+)"[^>]*>[^<]*Moodle Solver Test Course', html)
    if not match:
        match = re.search(r'/course/view\.php\?id=(\d+)', html)
    if not match:
        raise SystemExit("test course not found; run make up")
    return int(match.group(1))


def find_quizzes(session, course_id):
    _, html = session.get(f"/course/view.php?id={course_id}")
    cmids = []
    for cmid in re.findall(r'/mod/quiz/view\.php\?id=(\d+)', html):
        if int(cmid) not in cmids:
            cmids.append(int(cmid))
    if len(cmids) < 2:
        raise SystemExit("two test quizzes not found")
    return cmids[:2]


def start_attempt(session, cmid):
    _, view = session.get(f"/mod/quiz/view.php?id={cmid}")
    form = re.search(r'<form method="post" action="[^"]*startattempt\.php"[^>]*>(.*?)</form>', view, re.S)
    if not form:
        raise SystemExit(f"start attempt form not found for cmid={cmid}")
    sesskey = re.search(r'name="sesskey" value="([^"]+)"', form.group(1)).group(1)
    _, html = session.post("/mod/quiz/startattempt.php", {"cmid": cmid, "sesskey": sesskey})
    match = re.search(r"attempt=(\d+)", html)
    if not match:
        raise SystemExit("could not start attempt")
    return match.group(1)


def finish_attempt(session, cmid, attempt):
    _, summary = session.get(f"/mod/quiz/summary.php?attempt={attempt}&cmid={cmid}")
    form = re.search(r'<form[^>]*action="[^"]*processattempt\.php[^"]*"[^>]*>(.*?)</form>', summary, re.S)
    if not form:
        raise SystemExit("summary form not found")
    fields = dict(re.findall(r'<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>', form.group(1)))
    fields["finishattempt"] = "1"
    fields.setdefault("attempt", attempt)
    url, review = session.post(f"/mod/quiz/processattempt.php?cmid={cmid}", fields)
    if "review.php" not in url:
        _, review = session.get(f"/mod/quiz/review.php?attempt={attempt}&cmid={cmid}")
    return summary, review


def main():
    os.makedirs(OUT, exist_ok=True)
    session = Session()
    _, html = session.get("/login/index.php")
    token = re.search(r'name="logintoken" value="([^"]+)"', html).group(1)
    session.post("/login/index.php", {
        "username": USER, "password": PASSWORD, "logintoken": token, "anchor": "",
    })

    course_id = find_course_id(session)
    quiz_a, quiz_b = find_quizzes(session, course_id)
    print("course", course_id, "quiz A", quiz_a, "quiz B", quiz_b)

    attempt_a = start_attempt(session, quiz_a)
    for page in range(len(TYPE_NAMES)):
        _, page_html = session.get(f"/mod/quiz/attempt.php?attempt={attempt_a}&cmid={quiz_a}&page={page}")
        form_html = extract_form(page_html)
        if not form_html:
            raise SystemExit(f"responseform not found on page {page}")
        write_fixture(f"attempt-a-q{page + 1:02d}-{TYPE_NAMES[page]}.html",
                      body_attrs(page_html), form_html)
    summary, review = finish_attempt(session, quiz_a, attempt_a)

    write_fixture("summary.html", body_attrs(summary), "")
    review_block = re.search(r'<div id="question-\d+-\d+" class="que [^"]*">.*?(?=<div id="question-|\Z)', review, re.S)
    write_fixture("review.html", body_attrs(review), review_block.group(0) if review_block else "")

    attempt_b = start_attempt(session, quiz_b)
    _, page_html = session.get(f"/mod/quiz/attempt.php?attempt={attempt_b}&cmid={quiz_b}&page=0")
    form_html = extract_form(page_html)
    if not form_html:
        raise SystemExit("responseform not found for test B")
    write_fixture("attempt-b-multi.html", body_attrs(page_html), form_html)
    finish_attempt(session, quiz_b, attempt_b)

    meta = {
        "moodle": "4.5.17+ (Build: 20261215)",
        "moodle_commit": "6c9700dc",
        "theme": "theme_adaptable 405.2.9",
        "url": BASE,
        "note": "Anonymized question markup captured from the local Moodle stand.",
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print("done")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print("fixtures: FAIL -", exc, file=sys.stderr)
        raise
