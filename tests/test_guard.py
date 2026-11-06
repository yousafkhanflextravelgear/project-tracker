import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class GuardSuite(unittest.TestCase):
    """Renders the template for a sample project and runs the access-control tests (tests/js/guard.test.js) against it."""

    def test_owner_only_tools_and_every_public_function_guarded(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        script = os.path.join(ROOT, "skills", "tracker-setup", "scripts", "prepare_tracker.py")
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([sys.executable, "-I", script, "--template", os.path.join(ROOT, "skills", "tracker-setup", "template"), "--out", d,
                                "--sheet-id", "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg", "--project-name", "Acme Rollout",
                                "--pm-name", "Pat Lee", "--pm-email", "pat@example.com"], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            env = dict(os.environ, TRACKER_DIR=d)
            r = subprocess.run([node, os.path.join(ROOT, "tests", "js", "guard.test.js")], capture_output=True, text=True, env=env)
            self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-1000:])
            self.assertIn(" 0 failed", r.stdout)


if __name__ == "__main__":
    unittest.main()
