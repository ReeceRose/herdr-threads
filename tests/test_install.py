import importlib.util
import json
import os
import unittest

spec = importlib.util.spec_from_file_location("install", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../install.py"))
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)


class Merge(unittest.TestCase):
    def test_adds_and_never_replaces(self):
        text = '{\n  "global": {\n    "a": "mine"\n  },\n  "empty": {}\n}\n'
        ours = {"global": {"a": "theirs", "b": "new"}, "empty": {"c": "x"}, "mod:m": {"d": "y"}}
        merged = install.merge(text, ours)
        self.assertEqual(json.loads(merged), {"global": {"a": "mine", "b": "new"}, "empty": {"c": "x"}, "mod:m": {"d": "y"}})
        self.assertEqual(install.merge(merged, ours), merged)

    def test_empty_file(self):
        self.assertEqual(json.loads(install.merge("{}", {"global": {"a": "b"}})), {"global": {"a": "b"}})


if __name__ == "__main__":
    unittest.main()
