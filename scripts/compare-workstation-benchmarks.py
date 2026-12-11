#!/usr/bin/env python3
"""Compare bounded, synthetic LCC-09 candidate receipts; never infer a release pass."""
import argparse
import json
from pathlib import Path
import re
from statistics import median

MAX_RECEIPT_BYTES = 1024 * 1024
DIGEST = re.compile(r"[0-9a-f]{64}")
SHA = re.compile(r"[0-9a-f]{40}")
RANGES = [(1, 10), (11, 20), (21, 29), (30, 38), (39, 47),
          (48, 56), (57, 65), (66, 74)]
METRICS = ("elapsedMs", "requestBodyBytes", "responseBodyBytes",
           "workerElapsedMs", "workerNodeCpuMs", "workerNodeRssMiBAtEnd",
           "availableMiBBefore", "availableMiBAfter")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def integer(value, minimum=0, maximum=2**53-1):
    return type(value) is int and minimum <= value <= maximum


def digest(value, pattern=DIGEST):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def read_receipt(path):
    with Path(path).open("rb") as stream:
        raw = stream.read(MAX_RECEIPT_BYTES + 1)
    require(len(raw) <= MAX_RECEIPT_BYTES, "Benchmark receipt exceeds size limit.")
    return json.loads(raw)


RENDER_PHASES = ("validationMs", "versionCheckMs", "inputStagingMs", "cliBuildMs",
                 "outputReadMs", "cleanupMs")


def validate_render_timing(value):
    require(isinstance(value, dict) and value.get("protocol") == "omi-render-phases/1"
            and all(integer(value.get(k)) for k in (*RENDER_PHASES, "totalMs"))
            and type(value.get("versionPromiseReused")) is bool,
            "Invalid renderer phase timing.")
    require(abs(sum(value[k] for k in RENDER_PHASES) - value["totalMs"]) <= 4,
            "Renderer phase timing does not reconcile.")
    # Rebuild a fixed schema. Unknown fields never propagate into a receipt.
    return {"protocol": value["protocol"], **{k: value[k] for k in (*RENDER_PHASES, "totalMs")},
            "versionPromiseReused": value["versionPromiseReused"]}


def validate_operation(value, sampled):
    require(isinstance(value, dict) and all(integer(value.get(k)) for k in METRICS)
            and digest(value.get("responseSha256")), "Invalid benchmark operation.")
    sample = value.get("samples")
    if sampled:
        require(isinstance(sample, dict) and
                sample.get("protocol") == "omi-linux-workstation-samples/1",
                "Missing process sampling receipt.")
        for key in ("processSamples", "workspaceScans", "partialOrUnavailableProcessScans",
                    "partialOrUnavailableWorkspaceScans"):
            require(integer(sample.get(key)), "Invalid sample coverage.")
        for key in ("sampledPeakSummedRssBytes", "sampledPeakWorkspaceAllocatedBytes"):
            require(sample.get(key) is None or integer(sample[key]), "Invalid sampled peak.")
        require(type(sample.get("sampleLimitReached")) is bool and
                integer(sample.get("samplingIntervalMs"), 1), "Invalid sampling policy.")
    else:
        require(sample is None, "Mixed sampling policy within receipt.")
    return value


def summarize(receipt):
    require(isinstance(receipt, dict) and receipt.get("format") == "omi-workstation-publication-smoke/1"
            and receipt.get("target") == "linux-x64" and digest(receipt.get("sourceSha"), SHA)
            and digest(receipt.get("candidateManifestSha256")) and digest(receipt.get("dependencyManifestSha256"))
            and receipt.get("pdfRendering") == "passed", "Invalid Linux candidate receipt.")
    browser = receipt.get("chromium")
    require(isinstance(browser, dict) and digest(browser.get("executableSha256")) and
            all(isinstance(browser.get(k), str) and re.fullmatch(r"\d+(?:\.\d+){2,3}", browser[k])
                for k in ("version", "playwrightVersion")) and
            isinstance(receipt.get("nodeVersion"), str) and
            re.fullmatch(r"\d+\.\d+\.\d+", receipt["nodeVersion"]),
            "Invalid tool identity.")
    data = receipt.get("longIssueBenchmark")
    require(isinstance(data, dict) and data.get("format") == "omi-workstation-long-issue-performance/1"
            and data.get("fixture") == "synthetic-fixed-layout-v1"
            and data.get("physicalPages") == 74 and data.get("articleCount") == 8
            and data.get("syntheticNoteMarkers") == 152 and data.get("cpuAdmissionDisabled") is True
            and digest(data.get("htmlSha256")) and digest(data.get("jobSha256"))
            and integer(data.get("logicalParallelism"), 1, 65536)
            and integer(data.get("memoryReserveMiB"), 128, 16384),
            "Incompatible benchmark fixture or policy.")
    sampled = data.get("sampledProcessTreeAndWorkspace", False)
    require(type(sampled) is bool, "Invalid sampling flag.")
    runs = data.get("measurements")
    require(isinstance(runs, list) and 1 <= len(runs) <= 3, "Invalid benchmark repetition count.")
    rows = []
    for index, run in enumerate(runs, 1):
        require(isinstance(run, dict) and run.get("run") == index, "Invalid run sequence.")
        render = validate_operation(run.get("render"), sampled)
        inspect = validate_operation(run.get("inspect"), sampled)
        articles = run.get("articles")
        require(isinstance(articles, list) and len(articles) == len(RANGES), "Invalid article count.")
        slices, inspections = [], [inspect]
        require(inspect["requestBodyBytes"] == render["responseBodyBytes"],
                "Full inspection input size differs from rendered output.")
        for article_index, (item, (first, last)) in enumerate(zip(articles, RANGES), 1):
            require(isinstance(item, dict) and (item.get("article"), item.get("firstPage"), item.get("lastPage"))
                    == (article_index, first, last), "Invalid reviewed article ranges.")
            sliced = validate_operation(item.get("slice"), sampled)
            checked = validate_operation(item.get("inspect"), sampled)
            require(sliced["requestBodyBytes"] == render["responseBodyBytes"] and
                    checked["requestBodyBytes"] == sliced["responseBodyBytes"],
                    "Slice or inspection input size mismatch.")
            slices.append(sliced)
            inspections.append(checked)
        operations = [render, *slices, *inspections]
        totals = {name: sum(op[metric] for op in operations) for name, metric in (
            ("totalOperationElapsedMs", "elapsedMs"),
            ("totalRequestBodyBytes", "requestBodyBytes"), ("totalResponseBodyBytes", "responseBodyBytes"))}
        require(all(integer(run.get(k)) and run[k] == value for k, value in totals.items()),
                "Benchmark totals do not reconcile.")
        total = totals["totalOperationElapsedMs"]
        row = {**totals, "renderElapsedMs": render["elapsedMs"],
               "inspectionElapsedMs": sum(op["elapsedMs"] for op in inspections),
               "sliceElapsedMs": sum(op["elapsedMs"] for op in slices),
               "renderSharePercent": round(render["elapsedMs"] * 100 / total, 2) if total else None,
               "renderedPdfBytes": render["responseBodyBytes"],
               "repeatedSliceInputBytes": sum(op["requestBodyBytes"] for op in slices),
               "avoidableSliceInputBytesIfOneUpload": 7 * render["responseBodyBytes"],
               "maxNodeRssMiBAtOperationEnd": max(op["workerNodeRssMiBAtEnd"] for op in operations)}
        if sampled:
            # Missing/partial observations must never masquerade as zero.
            samples = [op["samples"] for op in operations]
            row["operationsWithPartialSamples"] = sum(
                1 for v in samples if v["partialOrUnavailableProcessScans"] or
                v["partialOrUnavailableWorkspaceScans"] or v["sampleLimitReached"] or
                not v["processSamples"] or not v["workspaceScans"])
            for field in ("sampledPeakSummedRssBytes", "sampledPeakWorkspaceAllocatedBytes"):
                values = [v.get(field) for v in samples]
                row[field] = max(values) if all(v is not None for v in values) else None
        timing = render.get("renderTiming")
        if timing is not None:
            timing = validate_render_timing(timing)
            require(timing["totalMs"] <= render["workerElapsedMs"] + 1,
                    "Renderer phase timing exceeds worker attempt.")
            row.update({"renderValidationMs": timing["validationMs"],
                        "renderVersionCheckMs": timing["versionCheckMs"],
                        "renderInputStagingMs": timing["inputStagingMs"],
                        "renderCliBuildMs": timing["cliBuildMs"],
                        "renderOutputReadMs": timing["outputReadMs"],
                        "renderCleanupMs": timing["cleanupMs"],
                        "renderProfileTotalMs": timing["totalMs"]})
        batch = run.get("batchComparison")
        if batch is not None:
            require(isinstance(batch, dict) and batch.get("descriptiveOnly") is True,
                    "Invalid batch comparison.")
            extraction = validate_operation(batch.get("extraction"), sampled)
            checked = batch.get("articles")
            require(extraction["requestBodyBytes"] == render["responseBodyBytes"] and
                    isinstance(checked, list) and len(checked) == len(RANGES),
                    "Invalid batch input or article count.")
            output_size = 0
            for index, (item, (first, last)) in enumerate(zip(checked, RANGES), 1):
                require(isinstance(item, dict) and
                        (item.get("article"), item.get("firstPage"), item.get("lastPage")) == (index, first, last)
                        and digest(item.get("pdfSha256")), "Invalid verified batch range.")
                check = validate_operation(item.get("inspect"), sampled)
                output_size += check["requestBodyBytes"]
            require(extraction["responseBodyBytes"] == output_size + 48 + 44 * len(RANGES),
                    "Batch response size does not reconcile.")
            expected = {
                "legacySliceRequestBodyBytes": row["repeatedSliceInputBytes"],
                "batchSliceRequestBodyBytes": extraction["requestBodyBytes"],
                "avoidedSliceRequestBodyBytes": row["avoidableSliceInputBytesIfOneUpload"],
                "legacySliceElapsedMs": row["sliceElapsedMs"],
                "batchSliceElapsedMs": extraction["elapsedMs"],
            }
            require(all(integer(batch.get(k)) and batch[k] == value for k, value in expected.items()),
                    "Batch comparison totals do not reconcile.")
            row.update({"batchSliceElapsedMs": extraction["elapsedMs"],
                        "batchSliceInputBytes": extraction["requestBodyBytes"],
                        "measuredAvoidedSliceInputBytes": batch["avoidedSliceRequestBodyBytes"]})
        rows.append(row)
    require(all(row.keys() == rows[0].keys() for row in rows), "Mixed batch coverage.")
    medians = {k: median([row[k] for row in rows]) if all(row[k] is not None for row in rows) else None
               for k in rows[0]}
    return {
        "sourceSha": receipt["sourceSha"], "candidateManifestSha256": receipt["candidateManifestSha256"],
        "dependencyManifestSha256": receipt["dependencyManifestSha256"],
        "target": receipt["target"], "nodeVersion": receipt["nodeVersion"],
        "chromium": {k: browser[k] for k in ("version", "playwrightVersion", "executableSha256")},
        "fixture": {"id": data["fixture"], "htmlSha256": data["htmlSha256"], "jobSha256": data["jobSha256"]},
        "logicalParallelism": data["logicalParallelism"], "memoryReserveMiB": data["memoryReserveMiB"],
        "sampledProcessTreeAndWorkspace": sampled, "repetitionCount": len(rows),
        "medians": medians, "runs": rows,
    }


def compare(baseline, candidate):
    old, new = summarize(baseline), summarize(candidate)
    require(old["fixture"] == new["fixture"], "Benchmark inputs differ; do not compare.")
    differences = [k for k in ("target", "nodeVersion", "chromium", "logicalParallelism",
                   "memoryReserveMiB", "sampledProcessTreeAndWorkspace") if old[k] != new[k]]
    # Even matching receipts cannot establish identical hosted hardware,
    # load, complete runtime dependency identity or causal improvement.
    if ("renderCliBuildMs" in old["medians"]) != ("renderCliBuildMs" in new["medians"]):
        differences.append("renderPhaseCoverageDiffers")
    differences.extend(["hostHardwareAndLoadNotProvenEqual", "fullRuntimeDependencyIdentityNotProvenEqual"])
    metrics = {}
    for key in old["medians"].keys() & new["medians"].keys():
        a, b = old["medians"][key], new["medians"][key]
        if a is not None and b is not None:
            metrics[key] = {"baseline": a, "candidate": b, "delta": round(b-a, 2)}
    return {"format": "omi-workstation-performance-comparison/1",
            "baseline": old, "candidate": new, "comparisonLimitations": differences,
            "descriptiveOnly": True, "speedupEstablished": False,
            "releaseAcceptance": False, "medianDeltas": metrics}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path, nargs="?")
    args = parser.parse_args()
    base = read_receipt(args.baseline)
    result = (compare(base, read_receipt(args.candidate)) if args.candidate else
              {"format": "omi-workstation-performance-summary/1", **summarize(base),
               "descriptiveOnly": True, "releaseAcceptance": False})
    print(json.dumps(result, indent=2, sort_keys=True, allow_nan=False))


if __name__ == "__main__":
    main()
