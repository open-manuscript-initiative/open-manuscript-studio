"""Pure notebook input-contract tests; no kernel or user code executes."""
import json
import tempfile
import unittest
from pathlib import Path
from notebook import notebook_cells


class NotebookContract(unittest.TestCase):
    def read(self, data):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "main.ipynb"
            path.write_text(json.dumps(data), encoding="utf-8")
            return notebook_cells(path)

    def test_only_code_cells_in_order(self):
        self.assertEqual(self.read({"nbformat": 4, "cells": [
            {"cell_type": "code", "source": ["n=41\n", "n+=1"], "outputs": [{"text": "never"}]},
            {"cell_type": "markdown", "source": "raise Exception()"},
            {"cell_type": "raw", "source": "not code"},
            {"cell_type": "code", "source": "n"},
        ]}), [(1, "n=41\nn+=1"), (4, "n")])

    def test_reject_unsupported_language_and_limits(self):
        with self.assertRaises(ValueError):
            self.read({"nbformat": 4, "metadata": {"kernelspec": {"language": "julia"}}, "cells": []})
        with self.assertRaises(ValueError):
            self.read({"nbformat": 4, "cells": [{"cell_type": "code", "source": ""}] * 51})
        with self.assertRaises(ValueError):
            self.read({"nbformat": 3, "cells": []})
        with self.assertRaises(ValueError):
            self.read({"nbformat": 4, "cells": [{"cell_type": "script", "source": "print(42)"}]})
        with self.assertRaises(ValueError):
            self.read({"nbformat": 4, "cells": [{"cell_type": "code", "source": "\0"}]})


if __name__ == "__main__":
    unittest.main()
