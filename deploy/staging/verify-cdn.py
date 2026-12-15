#!/usr/bin/env python3
"""Read-only, same-origin CDN smoke test. python3 verify-cdn.py https://host"""
import concurrent.futures as cf
from html.parser import HTMLParser
import json
import re
import statistics
import subprocess
import sys
from urllib.parse import urlsplit


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = {}
        self.closed = False

    def handle_starttag(self, name, attrs):
        if name != "meta" or self.closed:
            return
        attrs = dict(attrs)
        key = attrs.get("property") or attrs.get("name", "")
        if key.startswith(("og:", "twitter:")):
            check(key not in self.tags, "duplicate " + key)
            self.tags[key] = (attrs.get("content") or "").strip()

    def handle_endtag(self, name):
        if name == "head":
            self.closed = True


def jpeg_size(data):
    check(data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9"), "invalid JPEG start/end")
    offset = 2
    while offset + 8 < len(data) and data[offset] == 255:
        code = data[offset + 1]
        if code == 255:
            offset += 1
            continue
        n = int.from_bytes(data[offset + 2:offset + 4], "big")
        check(n >= 2 and offset + 2 + n <= len(data), "truncated JPEG segment")
        if code in {192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207}:
            return (int.from_bytes(data[offset + 7:offset + 9], "big"),
                    int.from_bytes(data[offset + 5:offset + 7], "big"))
        if code == 218:
            break
        offset += 2 + n
    raise ValueError("JPEG dimensions missing")


def curl(url):
    result = subprocess.run([
        "curl", "-q", "--proto", "=https", "-g", "-sS", "-A", "Tomediya-CDN-Check",
        "--connect-timeout", "6", "--max-time", "16", "--max-filesize", "12582912",
        "-w", r"\n__CURL_RESULT__%{http_code}\t%{time_total}\t%{header_json}", "--", url
    ], capture_output=True, timeout=20)
    check(not result.returncode, "curl " + result.stderr.decode(errors="replace")[:130].strip())
    body, meta = result.stdout.rsplit(b"\n__CURL_RESULT__", 1)
    status, seconds, headers = meta.split(b"\t", 2)
    return int(status), body, {k.lower(): ", ".join(v) for k, v in json.loads(headers).items()}, float(seconds)


def fetch(base, path, types=None, dynamic=False):
    check(path.startswith("/") and not path.startswith("//") and not re.search(r"[\s\\#]", path), "bad path")
    status, body, h, seconds = curl(base + path)
    if not types:
        check(status in (403, 404, 405, 410), f"{path} expected denied, got HTTP {status}")
        return status
    check(status == 200 and body, f"{path} HTTP {status}, {len(body)} bytes")
    mime = h.get("content-type", "").split(";")[0].strip().lower()
    check(mime in types, f"{path} MIME {mime}")
    if dynamic:
        cc = h.get("cache-control", "").lower()
        check(("no-cache" in cc or "no-store" in cc or ("private" in cc and re.search(r"\bmax-age=0\b", cc))) and
              "public" not in cc and not re.search(r"s-maxage=[1-9]", cc), f"{path} cache-control {cc!r}")
        check(not int(h.get("age", 0)) and h.get("cf-cache-status", "").upper() != "HIT", f"{path} shared-cache hit")
    return body, h, seconds


def page(base, event):
    k = event["id"] if event else "index"
    path = "/events/" + k if event else "/"
    html, h, _ = fetch(base, path, ("text/html",), True)
    check("noindex" in h.get("x-robots-tag", "").lower(), "missing noindex")
    head = Head()
    head.feed(html.decode("utf-8-sig"))
    tags = head.tags
    check(tags.get("og:url") == base + path, "wrong og:url " + str(tags.get("og:url"))[:130])
    check(tags.get("og:title") and tags.get("og:description"), "incomplete OG text")
    if event:
        check(tags["og:title"].startswith(event["title"].strip()), "wrong OG title")
    check(tags.get("twitter:card") == "summary_large_image", "twitter:card")
    check(tags.get("og:image:type") == "image/jpeg" and tags.get("og:image:width") == "1200"
          and tags.get("og:image:height") == "630", "og:image metadata")
    url = tags.get("og:image", "")
    check(url == tags.get("twitter:image") and re.fullmatch(
        re.escape(base + "/opengraph/" + k + ".jpg") + r"\?v=[0-9a-f]{12,128}", url),
        "wrong og:image URL " + url[:145])
    data, headers, duration = fetch(base, url[len(base):], ("image/jpeg",))
    check(1000 <= len(data) < 5 * 1024 * 1024, f"JPEG bytes {len(data)}")
    if "content-length" in headers:
        check(int(headers["content-length"]) == len(data), "JPEG Content-Length mismatch")
    check(jpeg_size(data) == (1200, 630), "JPEG size not 1200x630")
    return len(data), duration


def main(base):
    u = urlsplit(base)
    check(u.scheme == "https" and u.hostname and not u.username and not u.password and not u.query and
          not u.fragment and u.path in ("", "/"), "pass https://HOST only")
    base = "https://" + u.netloc
    raw, h, _ = fetch(base, "/api/events", ("application/json",), True)
    events = json.loads(raw)["events"]
    check(isinstance(events, list) and 1 <= len(events) <= 500, "bad event count")
    ids = {ev["id"] for ev in events}
    check(len(ids) == len(events) and all(re.fullmatch(r"[0-9]+-[0-9]+", k) for k in ids), "bad event IDs")
    print(f"{base} API {len(events)} events, cache-control={h.get('cache-control')}", flush=True)
    for path in ("/account/login", "/api/preview"):
        print(path, fetch(base, path), flush=True)
    assets = [("/style.css", ("text/css",)), ("/app.js", ("text/javascript", "application/javascript")),
              ("/header-logo.svg", ("image/svg+xml",)), ("/event.css", ("text/css",)),
              ("/event.js", ("text/javascript", "application/javascript"))]
    for path, types in assets:
        fetch(base, path, types)
    samples = {}
    for kind in ("banner", "important", "site"):
        for ev in events:
            path = ev.get("webLayouts", {}).get(kind)
            if path:
                check(re.fullmatch("/event-layout/" + ev["id"] + r"/[0-9a-zA-Z_-]+/" + kind + r"\?v=[0-9a-f]+", path),
                      "unexpected layout URL")
                samples[kind] = path
                break
        if len(samples) >= 2:
            break
    check(samples, "no sample layouts in API")
    for path in samples.values():
        data, headers, _ = fetch(base, path, ("text/html",))
        check(b"<!doctype html>" in data[:100].lower() and b'id="card-art"' in data, "missing card-art in layout")
        cc = headers.get("cache-control", "").lower()
        check("private" in cc or "no-store" in cc, "shared layout cache")
    print(f"assets {len(assets)} OK, layouts {', '.join(samples)} OK", flush=True)
    results, errors = [], []
    with cf.ThreadPoolExecutor(2) as pool:
        todo = {pool.submit(page, base, ev): ev["id"] if ev else "home" for ev in [None, *events]}
        for job in cf.as_completed(todo):
            try:
                results.append(job.result())
            except Exception as e:
                errors.append(f"{todo[job]} {e}")
    print(f"HTML+OG+JPEG {len(results)}/{len(todo)} passed")
    if results:
        sizes, durations = zip(*results)
        print(f"JPEG 1200x630, {min(sizes)}–{max(sizes)} bytes, median {statistics.median(durations):.2f}s, max {max(durations):.2f}s")
    if errors:
        raise ValueError("\n".join(errors[:7]))
    print("PASS")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("usage: verify-stage.py https://HOST")
        main(sys.argv[1])
    except Exception as err:
        sys.exit("FAIL " + str(err))
