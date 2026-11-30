"""Regression coverage for first pairing, roaming, revocation and legacy plugin caches."""
import http.client
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
import pi_settings as pi
import plugin_sync as plugins


class RemoteAccessTest(unittest.TestCase):
    def test_pair_roam_revoke(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = dict(url="http://10.42.0.1:8765", key="fixture-key-for-testing", ssid="Test", wifi="fixture-wifi")
            path = root / "config.json"
            pi.write_config(path, config)
            url = pi.remote_url(config)
            host = url.split("//")[1]
            direct = True
            def hotspot(local, peer, requested_host, origin):
                return direct and origin == "http://" + requested_host and requested_host in (host, "10.42.0.1:8765")
            with patch.multiple(server, PI_PATH=path, PI_CONFIG=config, TOKEN=config["key"],
                                BROWSERS=pi.BrowserRegistry(root, config["key"]), hotspot_request=hotspot), server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as httpd:
                thread = threading.Thread(target=httpd.serve_forever, daemon=True)
                thread.start()
                def call(action, data=None, cookie="", key="", origin=url, authority=host):
                    con = http.client.HTTPConnection(*httpd.server_address, timeout=3)
                    try:
                        con.request("POST", "/api/" + action, json.dumps(data or {}), {
                            "Origin": origin, "Host": authority, "Cookie": cookie, "X-QC-Key": key})
                        response = con.getresponse()
                        return response.status, json.load(response), response.getheader("Set-Cookie")
                    finally:
                        con.close()
                try:
                    self.assertEqual(call("browser-register", {"name":"Tablet"}, origin=config["url"], authority="10.42.0.1:8765")[0], 403)
                    status, info, header = call("browser-register", {"name":"Tablet"}, key="obsolete")
                    self.assertEqual(status, 200)
                    self.assertIn("HttpOnly", header)
                    self.assertIn("SameSite=Strict", header)
                    cookie = header.split(";")[0]
                    self.assertNotIn(cookie.split("=")[1], server.BROWSERS.path.read_text())
                    browser = info["current"]
                    direct = False
                    server.BROWSERS = pi.BrowserRegistry(root, config["key"])
                    self.assertEqual(call("browser-status", cookie=cookie)[1]["current"], browser)
                    self.assertEqual(call("browser-status")[0], 403)
                    self.assertEqual(call("browser-status", cookie=cookie, origin="http://other.local")[0], 403)
                    self.assertEqual(call("browser-register", {"name":"Other"}, key=config["key"])[0], 403)
                    self.assertEqual(call("settings-language", {"value":"ko"}, cookie=cookie)[1]["language"], "ko")
                    self.assertEqual(call("settings-language", {"initial":"en"}, cookie=cookie)[1]["language"], "ko")
                    direct = True
                    self.assertEqual(call("browser-revoke", {"id":browser}, cookie=cookie)[0], 200)
                    direct = False
                    self.assertEqual(call("browser-status", cookie=cookie)[0], 403)
                    self.assertEqual(call("browser-status", key=config["key"])[0], 200)
                finally:
                    httpd.shutdown()
                    thread.join()

    def test_plugin_import_replaces_probe_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            key = "a" * 64
            owned, inactive, unknown = list(plugins.NAMES)[:3]
            result = dict(deviceKey=key, owned=[owned], inactive=[inactive], unknown=[unknown], checkedAt=100)
            plugins.save_snapshot(result, root, probe=True)
            self.assertEqual(plugins.load_plugin_status(key, root)["unknown"], [unknown])
            plugins.save_snapshot(result, root)
            self.assertEqual(plugins.load_plugin_status(key, root), dict(owned=[owned], inactive=[], unknown=[], checkedAt=None))


if __name__ == "__main__":
    unittest.main()
