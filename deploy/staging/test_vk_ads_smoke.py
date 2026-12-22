"""Offline tests for the standalone reader. No live credentials, HTTP or VK calls."""
import base64
import contextlib
from email.message import Message
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("smoke", Path(__file__).with_name("vk-ads-smoke.py"))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)
FAKE = base64.urlsafe_b64encode(bytes(range(32))).decode("ascii").rstrip("=")
DENIED = {"error": "Требуется авторизация."}
SUCCESS = {"version": 1, "authenticated": True, "status": "ok",
           **{section: {"ok": True, "confidential": "private-value"} for section in smoke.CHECKS}}


class Fixture:
    def __init__(self):
        self.anonymous = (401, DENIED)
        self.authorized = (200, SUCCESS)
        self.calls = []

    def open(self, request, timeout):
        assert request.full_url == "https://panel.stage.tomediya.ru/api/vk-ads/check"
        assert request.get_method() == "GET"
        assert not request.data and timeout == 48
        token = request.get_header("Authorization")
        self.calls.append(token)
        status, data = self.authorized if token else self.anonymous
        reply = io.BytesIO(json.dumps(data).encode("utf-8"))
        reply.status, reply.headers = status, Message()
        reply.headers["Content-Type"] = "application/json; charset=utf-8"
        return reply


@unittest.skipUnless(os.name == "posix", "Private file tests require a Unix filesystem")
class Pairing(unittest.TestCase):
    def setUp(self):
        # A temporary private directory under /tmp is used ONLY with a fixed mock key.
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.space = Path(tmp.name)
        self.folder = self.space / smoke.PRIVATE
        self.file = self.folder / smoke.FILENAME
        self.http = Fixture()
        for stub in (patch.dict(os.environ, {}, clear=True),
                     patch.object(smoke, "WORKSPACE", self.space),
                     patch.object(smoke, "build_opener", return_value=self.http),
                     patch.object(smoke.secrets, "token_urlsafe", return_value=FAKE)):
            stub.start()
            self.addCleanup(stub.stop)

    def run_cli(self, *args):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = smoke.main(list(args))
        value = out.getvalue()
        self.assertNotIn(FAKE, value)
        self.assertNotIn("private-value", value)
        return code, value

    def test_explicit_pair_then_read(self):
        self.assertEqual(self.run_cli()[0], 1)
        self.assertFalse(self.folder.exists())
        first = self.run_cli("--pair")
        digest = hashlib.sha256(FAKE.encode()).hexdigest()
        self.assertEqual(first, (0, smoke.APPROVE + digest + "\n" + digest[:12] + "\n"))
        self.assertEqual(stat.S_IMODE(self.folder.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.file.stat().st_mode), 0o600)
        self.assertEqual(self.run_cli("--pair"), first)
        smoke.secrets.token_urlsafe.assert_called_once_with(32)
        self.assertEqual(self.http.calls, [None, None, None])
        code, summary = self.run_cli()
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(summary)["verified"])
        self.assertEqual(self.http.calls[-2:], [None, "Bearer " + FAKE])
        self.http.authorized = (403, {})
        self.assertEqual(self.run_cli()[0], 1)
        self.assertEqual(self.file.read_text(), FAKE)

    def test_vault_wins_and_no_local_file(self):
        os.environ["TOMEDIYA_VK_READER"] = FAKE
        self.run_cli("--pair")
        self.assertEqual(self.run_cli()[0], 0)
        self.assertEqual(self.http.calls, [None, None, "Bearer " + FAKE])
        self.assertFalse(self.folder.exists())
        os.environ["TOMEDIYA_VK_READER"] = "wrong"
        with self.assertRaises(ValueError):
            self.run_cli("--pair")
        smoke.secrets.token_urlsafe.assert_not_called()

    def test_bad_preflight_or_redirect_never_sends_or_creates(self):
        self.assertIsNone(smoke.NoRedirect().redirect_request(None, None, 307, "", {}, "https://example.org"))
        for response in [(200, {}), (302, {}), (401, {"error": "Сеанс завершён."}), (403, {})]:
            self.http.anonymous = response
            with self.assertRaises(SystemExit):
                self.run_cli("--pair")
            self.assertFalse(smoke.check(self.http, FAKE)["verified"])
        self.assertFalse(self.folder.exists())
        self.assertFalse(any(self.http.calls))

    def test_refuse_permissions_links_invalid_files(self):
        self.folder.mkdir(mode=0o755)
        self.folder.chmod(0o755)
        with self.assertRaises(PermissionError):
            self.run_cli("--pair")
        self.folder.chmod(0o700)
        self.file.write_text("invalid")
        self.file.chmod(0o600)
        with self.assertRaises(ValueError):
            self.run_cli("--pair")
        self.assertEqual(self.file.read_text(), "invalid")
        self.file.write_text(FAKE)
        self.file.chmod(0o640)
        with self.assertRaises(PermissionError):
            self.run_cli()
        self.file.chmod(0o600)
        linked = self.space / "another"
        os.link(self.file, linked)
        with self.assertRaises(PermissionError):
            self.run_cli()
        self.file.unlink()
        self.file.symlink_to(linked)
        with self.assertRaises(OSError):
            self.run_cli()
        self.file.unlink()
        self.folder.rmdir()
        self.folder.symlink_to(self.space, target_is_directory=True)
        with self.assertRaises(OSError):
            self.run_cli("--pair")
        smoke.secrets.token_urlsafe.assert_not_called()

    def test_refuse_checkout_allow_empty_protected_mount(self):
        git = self.space / ".git"
        git.mkdir()
        (git / "HEAD").write_text("ref: refs/heads/test")
        with self.assertRaises(PermissionError):
            self.run_cli("--pair")
        self.assertFalse(self.folder.exists())
        (git / "HEAD").unlink()
        git.chmod(0o555)
        self.run_cli("--pair")
        self.assertTrue(self.file.exists())


if __name__ == "__main__":
    unittest.main()
