"""Offline pretraining. The Studio runtime and CI need neither Python nor torch."""
from pathlib import Path
import json
import random
import sys
import time

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from rapidfuzz.distance import Levenshtein

# output channels, kernel, stride, dilation
LAYERS = [(64, 5, 2, 1), (64, 5, 1, 1), (64, 3, 1, 1), (64, 3, 1, 2),
          (64, 3, 1, 4), (96, 3, 1, 1), (96, 3, 1, 2)]


class Reader(nn.Module):
    def __init__(self, classes):
        super().__init__()
        channels = 24
        self.blocks = nn.ModuleList()
        for out, size, stride, dilation in LAYERS:
            self.blocks.append(nn.Sequential(
                nn.Conv1d(channels, out, size, stride, (size // 2) * dilation, dilation, bias=False),
                nn.BatchNorm1d(out), nn.SiLU()))
            channels = out
        self.head = nn.Linear(channels, classes)

    def forward(self, inputs, lengths):
        x = inputs.transpose(1, 2).contiguous()
        valid = torch.arange(inputs.shape[1] // 2)[None, None, :] < lengths[:, None, None]
        for i, block in enumerate(self.blocks):
            x = block(x) * valid
            if i in (1, 3, 5):
                x = F.dropout(x, .12, self.training)
        return self.head(x.transpose(1, 2))


def batches(records, training):
    order = sorted(records, key=lambda r: len(r[0]) + (random.randrange(28) if training else 0))
    batches = [order[i:i+48] for i in range(0, len(order), 48)]
    if training:
        random.shuffle(batches)
    for batch in batches:
        xs, ys, chars = zip(*batch)
        lengths = torch.tensor([len(x) // 2 for x in xs])
        data = nn.utils.rnn.pad_sequence(xs, batch_first=True)
        if training:
            data *= torch.empty(len(xs), 1, 1).uniform_(.78, 1.16)
            data = data.clamp_(0, 1)
        yield data, lengths, ys, chars


@torch.no_grad()
def evaluate(model, records, alphabet):
    model.eval()
    errors = size = 0
    for data, lengths, _, targets in batches(records, False):
        outputs = model(data, lengths).argmax(-1)
        for out, target, length in zip(outputs, targets, lengths):
            text = [alphabet[c-1] for c in out[:length].unique_consecutive().tolist() if c]
            errors += Levenshtein.distance(target, text)
            size += len(target)
    return errors / size


def transfer(model, alphabet, source):
    _, old, state = torch.load(source, weights_only=True, map_location="cpu")
    model.blocks.load_state_dict({k.removeprefix('blocks.'): v for k, v in state.items() if k.startswith('blocks.')})
    with torch.no_grad():
        for i, c in enumerate([None] + alphabet):
            if c is not None and c not in old:
                continue
            j = 0 if c is None else old.index(c) + 1
            model.head.weight[i].copy_(state['head.weight'][j])
            model.head.bias[i].copy_(state['head.bias'][j])


def main(root, source=None, epochs=50):
    torch.set_num_threads(4)
    torch.manual_seed(1551)
    random.seed(1551)
    alphabet, manifest = json.loads((root / "data.json").read_text(encoding="utf-8"))
    matrix = torch.from_numpy(np.load(root / "lines.npy"))
    sets = {"train": [], "dev": []}
    index = 0
    for split, _, _, chars, labels, steps in manifest:
        if split in sets:
            sets[split].append((matrix[index:index+steps*2], torch.tensor(labels), chars))
        index += steps*2
    model = Reader(len(alphabet)+1)
    if source:
        transfer(model, alphabet, source)
    opt = torch.optim.AdamW(model.parameters(), lr=.003)
    best = float("inf")
    for epoch in range(1, epochs + 1):
        start = time.monotonic()
        model.train()
        for group in opt.param_groups:
            group["lr"] = .003 if epoch < 23 else .001 if epoch < 39 else .0004
            if source:
                group["lr"] = .0015 if epoch <= epochs * .6 else .0005 if epoch <= epochs * .85 else .0002
        losses = []
        for data, lengths, targets, _ in batches(sets["train"], True):
            scores = model(data, lengths).log_softmax(-1).transpose(0, 1)
            loss = F.ctc_loss(scores, torch.cat(targets), lengths, torch.tensor(list(map(len, targets))))
            opt.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 5.)
            opt.step()
            losses.append(loss.item())
        cer = evaluate(model, sets["dev"], alphabet)
        if cer < best:
            best = cer
            torch.save((epoch, alphabet, model.state_dict()), root / "best.pt")
        print(epoch, round(time.monotonic()-start, 2), round(np.mean(losses), 4), round(cer, 5), flush=True)


if __name__ == "__main__":
    if len(sys.argv) == 2:
        main(Path(sys.argv[1]))
    elif len(sys.argv) == 4:
        main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]))
    else:
        sys.exit("Usage: train.py TENSORS [SOURCE_CHECKPOINT EPOCHS]")
