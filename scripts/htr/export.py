"""Fuse batch normalization and quantize each output channel for the local worker."""
from pathlib import Path
import base64
import hashlib
import json
import sys

import numpy as np
import torch

from train import Reader, LAYERS


def pack(weight, bias):
    scales = np.maximum(1e-10, np.max(np.abs(weight), axis=1) / 127.)
    numbers = np.round(weight / scales[:, None]).astype(np.int8)
    return {
        "scales": [float(f"{n:.8g}") for n in scales],
        "bias": [float(f"{n:.8g}") for n in bias],
        "values": base64.b64encode(numbers.tobytes()).decode("ascii"),
    }


@torch.no_grad()
def export(checkpoint, out, profile="medieval"):
    epoch, alphabet, state = torch.load(checkpoint, weights_only=True, map_location="cpu")
    reader = Reader(len(alphabet) + 1)
    reader.load_state_dict(state)
    reader.eval()
    layers = []
    for (conv, norm, _), (_, size, stride, dilation) in zip(reader.blocks, LAYERS):
        fused = torch.nn.utils.fuse_conv_bn_eval(conv, norm)
        matrix = fused.weight.numpy().transpose(0, 2, 1).reshape(fused.out_channels, -1)
        layers.append(dict(size=size, stride=stride, dilation=dilation, **pack(matrix, fused.bias.numpy())))
    head = pack(reader.head.weight.numpy(), reader.head.bias.numpy())
    payload = dict(epoch=epoch, layers=layers, head=head)
    raw = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    out.write_bytes(raw.encode("utf-8"))
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    metadata = dict(encoder="omi-medieval-latin-" + digest, alphabet=alphabet,
                    credit="OMI Medieval Latin, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). "
                           "Trained on HTRomance Medieval Latin by Anthony Glaise, Thibault Clérice, "
                           "Federico Boschetti, Franz Fischer and Alix Chagué (CC BY 4.0, "
                           "https://doi.org/10.5281/zenodo.8288817). Images from BnF.")
    if profile != "medieval":
        name, terms, source = {
            "de": ("hanse-kurrent", "by", "FGHO, Hanse.Quellen.Lesen!, MIT. "
                   "https://huggingface.co/datasets/fgho/hanse-kurrent-xvi-lines and "
                   "https://huggingface.co/datasets/fgho/hanse-kurrent-xvii-rawxml"),
            "la": ("bullinger", "by-sa", "Bullinger HTR, P. B. Ströbel et al., CC BY-SA 4.0. "
                   "https://github.com/pstroe/bullinger-htr"),
            "hu": ("hungarian-synthetic", "by", "Synthetic OFL handwriting font renderings of "
                   "Kelemen Mikes, Törökországi levelek. https://mek.oszk.hu/06100/06150/html/mikeskem0010001.html"),
        }[profile]
        metadata["encoder"] = "omi-" + name + "-" + digest
        metadata["credit"] = (f"OMI {name}, CC {terms.upper()} 4.0 "
                              f"(https://creativecommons.org/licenses/{terms}/4.0/). "
                              f"Fine-tuned and quantized from OMI Medieval Latin using {source}. "
                              + metadata["credit"])
    out.with_suffix(".meta.json").write_bytes((json.dumps(metadata, ensure_ascii=False, indent=2) + "\n").encode())
    print(epoch, len(raw), digest)


if __name__ == "__main__":
    export(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
