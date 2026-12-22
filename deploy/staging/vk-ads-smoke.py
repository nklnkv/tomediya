#!/usr/bin/env python3
"""Pair or check a report reader in a dedicated advertising workspace. No VK keys."""
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import stat
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

URL = "https://panel.stage.tomediya.ru/api/vk-ads/check"
APPROVE = "https://panel.stage.tomediya.ru/account/vk-reader#"
WORKSPACE = Path("/workspace")
PRIVATE = ".tomediya-reader"
FILENAME = "reader"
CHECKS = ("account", "balance", "campaigns", "groups", "ads", "statistics")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request(opener, key=None):
    headers = {"Accept": "application/json", "Cache-Control": "no-store"}
    if key:
        headers["Authorization"] = "Bearer " + key
    try:
        response = opener.open(Request(URL, headers=headers), timeout=48)
    except HTTPError as exc:
        response = exc
    with response:
        if response.headers.get_content_type() != "application/json":
            return response.status, {}
        data = json.loads(response.read(65536))
        return response.status, data if isinstance(data, dict) else {}


def anonymous_check(opener):
    status, data = request(opener)
    return status, status == 401 and data == {"error": "Требуется авторизация."}


def check(opener, key):
    anonymous, ready = anonymous_check(opener)
    if not ready:
        return {"anonymous": anonymous, "verified": False}
    if not key:
        return {"anonymous": 401, "verified": False, "reason": "missing_reader"}
    status, data = request(opener, key)
    result = {"anonymous": 401, "reader": status, "verified": False}
    if data.get("version") != 1 or status not in (200, 503):
        return result
    result["panelAuthorized"] = True
    result["vkAuthenticated"] = data.get("authenticated") is True
    result["checks"] = {name: isinstance(data.get(name), dict) and data[name].get("ok") is True
                        for name in CHECKS}
    result["verified"] = (status == 200 and result["vkAuthenticated"] and
                          data.get("status") == "ok" and all(result["checks"].values()))
    return result


def validate(value):
    if len(value) != 43:
        raise ValueError()
    raw = base64.urlsafe_b64decode(value + "=")
    if len(raw) != 32 or base64.urlsafe_b64encode(raw).decode("ascii")[:-1] != value:
        raise ValueError()
    return value


def check_git(directory, *, allow_mount=False):
    if (directory / "HEAD").exists() and (directory / "objects").exists():
        raise PermissionError()
    marker = directory / ".git"
    try:
        info = marker.lstat()
    except FileNotFoundError:
        return
    # Codex may mount an empty read-only .git placeholder directly in /workspace.
    if allow_mount and stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o222 and not any(marker.iterdir()):
        return
    raise PermissionError()


def private_key(folder, create):
    # Open relative to a pinned directory FD. Never follow links or replace a file.
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open(FILENAME, flags, dir_fd=folder)
    except FileNotFoundError:
        if not create:
            return None
        fd = os.open(FILENAME, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW,
                     0o600, dir_fd=folder)
        with os.fdopen(fd, "wb") as stream:
            value = secrets.token_urlsafe(32)
            stream.write(value.encode("ascii"))
            stream.flush()
            os.fsync(stream.fileno())
        os.fsync(folder)
        fd = os.open(FILENAME, flags, dir_fd=folder)
    try:
        meta = os.fstat(fd)
        if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.geteuid()
                or stat.S_IMODE(meta.st_mode) != 0o600 or meta.st_nlink != 1):
            raise PermissionError()
        return validate(os.read(fd, 44).decode("ascii"))
    finally:
        os.close(fd)


def reader(create=False):
    configured = os.environ.get("TOMEDIYA_VK_READER")
    if configured is not None:
        return validate(configured)
    if not sys.platform.startswith("linux") or not WORKSPACE.exists():
        if not create:
            return None
        raise PermissionError()
    # This fixed root is not inferred from a download location, cwd, HOME or /tmp.
    if WORKSPACE.resolve() != WORKSPACE:
        raise PermissionError()
    root = WORKSPACE.stat()
    if root.st_uid != os.geteuid() or root.st_mode & 0o022:
        raise PermissionError()
    for parent in (WORKSPACE, *WORKSPACE.parents):
        check_git(parent, allow_mount=True)
    path = WORKSPACE / PRIVATE
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    try:
        folder = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    except FileNotFoundError:
        return None
    try:
        info = os.fstat(folder)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise PermissionError()
        check_git(path)
        return private_key(folder, create)
    finally:
        os.close(folder)


def main(argv):
    if argv not in ([], ["--pair"]):
        sys.exit("Запустите без аргументов для проверки или с --pair для привязки.")
    opener = build_opener(NoRedirect())
    if argv:
        if not anonymous_check(opener)[1]:
            sys.exit("Панель не подтвердила защищённый маршрут. Привязка остановлена.")
        fingerprint = hashlib.sha256(reader(create=True).encode("ascii")).hexdigest()
        print(APPROVE + fingerprint)
        print(fingerprint[:12])
        return 0
    summary = check(opener, reader())
    print(json.dumps(summary, indent=2))
    return 0 if summary["verified"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except PermissionError:
        sys.exit("Нет приватного каталога вне Git. Используйте отдельное окружение или секрет TOMEDIYA_VK_READER.")
    except (ValueError, URLError, OSError, http.client.HTTPException):
        sys.exit("Проверьте доступность панели, формат ответа и настройки ключа читателя. Доступ не подтверждён.")
