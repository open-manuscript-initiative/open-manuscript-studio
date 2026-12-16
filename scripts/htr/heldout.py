"""Write evaluation masks without requiring an NPZ reader in Studio."""
import base64
import json
from pathlib import Path
import sys

import numpy as np


def main(root):
    _, manifest = json.loads((root / "data.json").read_text(encoding="utf-8"))
    rows = (r for r in manifest if r[0] != "train")
    with np.load(root / "heldout.npz") as masks:
        for i, (split, page, line, chars, _, _) in enumerate(rows):
            mask = masks[f"arr_{i}"]
            yield json.dumps(dict(split=split, page=page, line=line, chars=chars, width=mask.shape[1],
                                  mask=base64.b64encode(mask.tobytes()).decode("ascii")))


if __name__ == "__main__":
    for record in main(Path(sys.argv[1])):
        print(record)
