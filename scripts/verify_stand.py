#!/usr/bin/env python3
"""Smoke check for the local Moodle Solver stand.

Logs in as the test student, walks all pages of both test quizzes, verifies
question types and images, submits the attempts and checks that the summary
and review pages work. Uses only the Python standard library.

Usage:
    python scripts/verify_stand.py [--url URL] [--course-id ID]
"""

import argparse
import http.cookiejar
import re
import sys
import urllib.parse
import urllib.request

EXPECTED_A = [
    "multichoice", "multichoice", "multichoice", "truefalse",
    "shortanswer", "match", "essay", "numerical",
]

EXPECTED_B = ["truefalse", "shortanswer", "multichoice", "numerical"]

KNOWN_TYPES = {
    "multichoice", "truefalse", "shortanswer", "match", "essay", "numerical",
}

DEFAULT_URL = "http://127.0.0.1:8000"
DEFAULT_USER = "student"
DEFAULT_PASSWORD = "Student123!"


class VerificationError(RuntimeError):
    pass


class MoodleSession:
    def __init__(self, base_url, username, password):
        self.base_url = base_url.rstrip("/")
        self.username = username
        self.password = password
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar)
        )

    def get(self, path):
        with self.opener.open(self.base_url + path) as response:
            return response.geturl(), response.read().decode("utf-8", "replace")

    def post(self, path, data):
        encoded = urllib.parse.urlencode(data).encode()
        with self.opener.open(self.base_url + path, encoded) as response:
            return response.geturl(), response.read().decode("utf-8", "replace")

    def login(self):
        _, html = self.get("/login/index.php")
        token = re.search(r'name="logintoken" value="([^"]+)"', html)
        if not token:
            raise VerificationError("Login form token not found")
        url, html = self.post("/login/index.php", {
            "username": self.username,
            "password": self.password,
            "logintoken": token.group(1),
            "anchor": "",
        })
        if "loginerrormessage" in html or "/login/index.php" in url:
            raise VerificationError("Student login failed")
        return url


def find_course_id(session, course_id):
    if course_id:
        return course_id
    _, html = session.get("/course/index.php?mycourses=1")
    match = re.search(r'/course/view\.php\?id=(\d+)"[^>]*>[^<]*Moodle Solver Test Course', html)
    if not match:
        raise VerificationError("Test course not found")
    return int(match.group(1))


def find_quiz_cmids(session, course_id):
    _, html = session.get("/course/view.php?id=%d" % course_id)
    cmids = []
    for cmid in re.findall(r'/mod/quiz/view\.php\?id=(\d+)', html):
        if int(cmid) not in cmids:
            cmids.append(int(cmid))
    if len(cmids) < 2:
        raise VerificationError("Expected two quizzes in the test course")
    return cmids[:2]


def start_attempt(session, cmid):
    _, view = session.get("/mod/quiz/view.php?id=%d" % cmid)
    form = re.search(
        r'<form method="post" action="[^"]*startattempt\.php"[^>]*>(.*?)</form>',
        view, re.S,
    )
    if not form:
        raise VerificationError("Start attempt form not found for quiz cmid=%d" % cmid)
    sesskey = re.search(r'name="sesskey" value="([^"]+)"', form.group(1)).group(1)
    url, html = session.post("/mod/quiz/startattempt.php", {"cmid": cmid, "sesskey": sesskey})
    match = re.search(r'attempt=(\d+)', url) or re.search(r'name="attempt" value="(\d+)"', html)
    if not match:
        raise VerificationError("Could not start an attempt for quiz cmid=%d" % cmid)
    return int(match.group(1))


def question_types(html):
    result = []
    for klass in re.findall(r'class="([^"]*\bque\b[^"]*)"', html):
        found = set(klass.split()) & KNOWN_TYPES
        if found:
            result.append(sorted(found)[0])
    return result


def check_attempt_pages(session, cmid, attempt_id, expected, per_page, check_images):
    pages = len(expected) // per_page
    seen = []
    for page in range(pages):
        _, html = session.get(
            "/mod/quiz/attempt.php?attempt=%d&cmid=%d&page=%d" % (attempt_id, cmid, page)
        )
        types = question_types(html)
        if len(types) != per_page:
            raise VerificationError(
                "Quiz cmid=%d page %d has %d questions, expected %d"
                % (cmid, page, len(types), per_page)
            )
        if check_images and any(t in ("multichoice", "numerical") for t in types):
            if "pluginfile.php" not in html:
                raise VerificationError("No question images found on page %d" % page)
        seen.extend(types)
    if seen != expected:
        raise VerificationError("Question types %r do not match expected %r" % (seen, expected))
    return seen


def submit_attempt(session, cmid, attempt_id):
    url, summary = session.get(
        "/mod/quiz/summary.php?attempt=%d&cmid=%d" % (attempt_id, cmid)
    )
    if "processattempt.php" not in summary:
        raise VerificationError("Summary page has no submit form")
    form = re.search(
        r'<form[^>]*action="[^"]*processattempt\.php[^"]*"[^>]*>(.*?)</form>',
        summary, re.S,
    )
    if not form:
        raise VerificationError("Submit form not found on summary page")
    fields = dict(re.findall(r'<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>', form.group(1)))
    if "sesskey" not in fields:
        raise VerificationError("sesskey missing in summary form")
    fields["finishattempt"] = "1"
    fields.setdefault("attempt", str(attempt_id))
    url, review = session.post("/mod/quiz/processattempt.php?cmid=%d" % cmid, fields)
    if "review.php" not in url:
        url, review = session.get(
            "/mod/quiz/review.php?attempt=%d&cmid=%d" % (attempt_id, cmid)
        )
    if "review.php" not in url and "This attempt has been finished" not in review:
        raise VerificationError("Attempt was not finished")
    return url, review


def check_review(session, cmid, attempt_id, expected_count):
    url, review = session.get(
        "/mod/quiz/review.php?attempt=%d&cmid=%d" % (attempt_id, cmid)
    )
    count = len(re.findall(r'class="[^"]*\bque\b', review))
    if count != expected_count:
        raise VerificationError(
            "Review page shows %d questions, expected %d" % (count, expected_count)
        )
    if "Finish review" not in review and "Continue" not in review:
        raise VerificationError("Review page navigation not found")
    return url


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--course-id", type=int, default=None)
    parser.add_argument("--user", default=DEFAULT_USER)
    parser.add_argument("--password", default=DEFAULT_PASSWORD)
    args = parser.parse_args()

    session = MoodleSession(args.url, args.user, args.password)
    session.login()
    print("login: ok")

    course_id = find_course_id(session, args.course_id)
    print("course id: %d" % course_id)

    quiz_a, quiz_b = find_quiz_cmids(session, course_id)
    print("quiz A cmid=%d, quiz B cmid=%d" % (quiz_a, quiz_b))

    attempt_a = start_attempt(session, quiz_a)
    check_attempt_pages(session, quiz_a, attempt_a, EXPECTED_A, 1, True)
    print("quiz A: 8 pages, all types and images ok")

    url_a, _ = submit_attempt(session, quiz_a, attempt_a)
    check_review(session, quiz_a, attempt_a, len(EXPECTED_A))
    print("quiz A: submitted, summary/review ok (%s)" % url_a)

    attempt_b = start_attempt(session, quiz_b)
    check_attempt_pages(session, quiz_b, attempt_b, EXPECTED_B, 2, False)
    print("quiz B: pages with 2 questions ok")

    url_b, _ = submit_attempt(session, quiz_b, attempt_b)
    check_review(session, quiz_b, attempt_b, 4)
    print("quiz B: submitted, summary/review ok (%s)" % url_b)

    print("stand verification: PASS")


if __name__ == "__main__":
    try:
        main()
    except VerificationError as exc:
        print("stand verification: FAIL - %s" % exc, file=sys.stderr)
        sys.exit(1)
