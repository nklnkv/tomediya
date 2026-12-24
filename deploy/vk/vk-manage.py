#!/usr/bin/env python3
"""Send one signed production command from stdin. Never resend after a timeout."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import stat
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, build_opener

ENDPOINT = "https://panel.tomediya.ru/api/vk-ads/manage"
READER_SHA = "2f746589d956619cc3f796a2119d53702c4a6f59f7f1375f198dfdff527900af"
PREFIX = b"tomediya-vk-manage-production-v1\n"
LIMIT = 6 * 1024 * 1024


def load_reader():
    path = Path(__file__).resolve().with_name("vk-ads-smoke.py")
    if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != READER_SHA:
        raise PermissionError()
    return runpy.run_path(str(path))


def signing_key(helper):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    root = helper["WORKSPACE"]
    if root.resolve() != root or root.stat().st_uid != os.geteuid() or root.stat().st_mode & 0o022:
        raise PermissionError()
    for parent in (root, *root.parents):
        helper["check_git"](parent, allow_mount=True)
    directory = root / helper["PRIVATE"]
    folder = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(folder)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise PermissionError()
        helper["check_git"](directory)
        fd = os.open("vk-manager.ed25519", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
        try:
            meta = os.fstat(fd)
            if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.geteuid() or meta.st_nlink != 1
                    or stat.S_IMODE(meta.st_mode) != 0o600 or meta.st_size != 32):
                raise PermissionError()
            return Ed25519PrivateKey.from_private_bytes(os.read(fd, 33))
        finally:
            os.close(fd)
    finally:
        os.close(folder)


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError()
    return obj


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


def command_bytes(raw, request_id):
    if len(raw) > LIMIT:
        raise ValueError()
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(data, dict) or data.get("op") not in (
        "list", "audiences", "creatives", "optimization", "pixel", "request",
        "preview", "apply", "result", "reconcile",
    ):
        raise ValueError()
    # Writes must go through preview and apply, never a top-level request.
    if data["op"] == "request" and (
        data.get("method") != "GET" or not isinstance(data.get("path"), str) or not data["path"]
        or not isinstance(data.get("query", {}), dict) or data.keys() - {"op", "method", "path", "query"}
    ):
        raise ValueError()
    body = encode({"at": time.time_ns() // 1000000, "requestId": request_id, "input": data})
    if len(body) > LIMIT:
        raise ValueError()
    return body


def strip_secrets(value):
    if isinstance(value, dict):
        return {k: strip_secrets(v) for k, v in value.items()
                if not re.search(r"token|authorization|cookie|secret|signature|headers|password|private_key", k, re.I)}
    if isinstance(value, list):
        return [strip_secrets(v) for v in value]
    return value


def main():
    request_id = secrets.token_hex(16)
    result = {"requestId": request_id, "http": None}
    error = "invalid_input"
    try:
        if len(sys.argv) != 1:
            raise ValueError()
        body = command_bytes(sys.stdin.buffer.read(LIMIT + 1), request_id)
        error = "client_not_ready"
        helper = load_reader()
        token = helper["reader"]()
        if not token:
            raise PermissionError()
        signed = signing_key(helper).sign(PREFIX + body)
        signature = base64.urlsafe_b64encode(signed).rstrip(b"=").decode("ascii")
        req = Request(ENDPOINT, data=body, method="POST", headers={
            "Origin": "https://panel.tomediya.ru", "X-Tomediya-Reader": "Bearer " + token, "X-Tomediya-Signature": signature,
            "Content-Type": "application/json", "Content-Length": str(len(body)),
            "Accept": "application/json", "Cache-Control": "no-store",
        })
        opener = build_opener(helper["NoRedirect"]())
        error = "unknown_result_do_not_retry"
        try:
            response = opener.open(req, timeout=100)
        except HTTPError as exc:
            response = exc
        with response:
            result["http"] = response.status
            if response.headers.get_content_type() != "application/json":
                raise ValueError()
            raw = response.read(1048577)
            if len(raw) > 1048576:
                raise ValueError()
            data = strip_secrets(json.loads(raw.decode("utf-8"), object_pairs_hook=unique))
            if not isinstance(data, dict) or any(x.encode("ascii") in encode(data) for x in (token, signature)):
                raise ValueError()
            result["data"] = data
        success = 200 <= result["http"] < 300
    except (Exception, KeyboardInterrupt):
        result["data"] = {"error": error}
        success = False
    sys.stdout.buffer.write(encode(result) + b"\n")
    return 0 if success else 1


if __name__ == "__main__":
    sys.exit(main())
