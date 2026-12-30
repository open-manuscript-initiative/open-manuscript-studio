"""Measure the synthetic release fixtures without retaining manuscript data."""

import json
import statistics
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def generate(directory, words):
    path = directory / f"{words}.docx"
    subprocess.run([
        "node", "scripts/generate-docx-stress-fixture.ts", "--words", str(words),
        "--words-per-paragraph", "50", "--heading-every", "100",
        "--note-every", "4", "--output", str(path),
    ], check=True, stdout=subprocess.DEVNULL)
    return path


def compress(source):
    target = source.with_name("compressed.docx")
    with ZipFile(source) as original:
        with ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=6) as out:
            for name in original.namelist():
                out.writestr(name, original.read(name))
        with ZipFile(target) as copy:
            if original.namelist() != copy.namelist() or any(
                original.read(name) != copy.read(name) for name in original.namelist()
            ):
                raise ValueError("DOCX parts changed during compression")
    if target.stat().st_size >= 1024**2:
        raise ValueError("Compressed fixture must exercise the sub-MiB case")
    return target


def measure(path, route, notes):
    with ZipFile(path) as archive:
        xml_bytes = archive.getinfo("word/document.xml").file_size
    times, memory = [], []
    for _ in range(3):
        data = json.loads(subprocess.check_output([
            "npm", "run", "--silent", "benchmark:docx", "--",
            "--input", str(path), "--assert-roundtrip",
        ]))
        observed = data["input"]
        progress = data["progress"]
        if (observed["route"] != route or observed["documentXmlBytes"] != xml_bytes
                or data["import"]["stats"]["notes"] != notes or not data["roundTrip"]["ok"]):
            raise ValueError(f"{path.name} failed the {route} reader, XML, note or round-trip check")
        if route == "monograph" and (
            progress["processedParagraphs"] != 18180 or progress["totalParagraphs"] != 18180
        ):
            raise ValueError("Incomplete monograph paragraph progress")
        times.append(data["timing"]["firstEditableModelMs"])
        memory.append(data["memory"]["maximumObservedRssMiB"])
    print(json.dumps(dict(fixture=path.name, route=route, size=path.stat().st_size,
                          xmlBytes=xml_bytes, notes=notes, runs=len(times),
                          medianModelMs=statistics.median(times),
                          medianRssMiB=statistics.median(memory))), flush=True)


def main():
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        measure(generate(directory, 20000), "regular", 99)
        measure(generate(directory, 100000), "large", 499)
        book = generate(directory, 900000)
        measure(book, "monograph", 4499)
        measure(compress(book), "monograph", 4499)


if __name__ == "__main__":
    main()
