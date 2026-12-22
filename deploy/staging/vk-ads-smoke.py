#!/usr/bin/env python3
"""Code in the advertising chat. Only use a scoped panel reader, never VK keys."""
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

URL = "https://panel.stage.tomediya.ru/api/vk-ads/check"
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


def check(opener, key):
    anonymous, _ = request(opener)
    if anonymous != 401:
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


if __name__ == "__main__":
    try:
        summary = check(build_opener(NoRedirect()), os.getenv("TOMEDIYA_VK_READER"))
    except (ValueError, URLError, OSError):
        sys.exit("Не удалось проверить транспорт или формат ответа. Доступ не подтверждён.")
    print(json.dumps(summary, indent=2))
    sys.exit(0 if summary["verified"] else 1)
