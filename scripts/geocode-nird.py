#!/usr/bin/env python3
"""Merge Census batch geocode output with NIRD raw CSV, retry no-match/tie
rows via the Census onelineaddress endpoint, and emit nird_hospitals.csv
with lat/lng columns.  Falls back to ZIP centroid for any address that
still can't match."""

import csv
import io
import json
import time
import urllib.parse
import urllib.request
import zipfile

RAW_CSV = "data/nird-seed/nird_hospitals_raw.csv"
BATCH_OUT = "data/nird-seed/census_output.csv"
FINAL = "data/nird-seed/nird_hospitals.csv"

ONELINE = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress"
GAZETTEER = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_zcta_national.zip"


def load_raw():
    with open(RAW_CSV) as f:
        return list(csv.DictReader(f))


def load_batch_matches():
    matches = {}
    with open(BATCH_OUT) as f:
        for row in csv.reader(f):
            if len(row) >= 6 and row[2] == "Match":
                try:
                    lng, lat = row[5].split(",")
                    matches[row[0]] = (float(lat), float(lng))
                except ValueError:
                    pass
    return matches


def oneline_lookup(address, city, state, zipc):
    q = f"{address}, {city}, {state} {zipc}"
    params = urllib.parse.urlencode({
        "address": q,
        "benchmark": "Public_AR_Current",
        "format": "json",
    })
    url = f"{ONELINE}?{params}"
    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            data = json.load(resp)
        matches = data.get("result", {}).get("addressMatches", [])
        if matches:
            c = matches[0]["coordinates"]
            return (c["y"], c["x"])
    except Exception as e:
        print(f"  oneline error {q[:60]}: {e}")
    return None


_zcta_cache = {}


def ensure_zcta_loaded():
    if _zcta_cache:
        return
    try:
        with urllib.request.urlopen(GAZETTEER, timeout=60) as r:
            buf = io.BytesIO(r.read())
        with zipfile.ZipFile(buf) as z:
            name = [n for n in z.namelist() if n.endswith(".txt")][0]
            with z.open(name) as f:
                text = f.read().decode("utf-8", errors="replace")
        for line in text.splitlines()[1:]:
            parts = [p.strip() for p in line.split("\t")]
            if len(parts) >= 7:
                try:
                    _zcta_cache[parts[0]] = (float(parts[5]), float(parts[6]))
                except ValueError:
                    pass
        print(f"  loaded {len(_zcta_cache)} zip centroids")
    except Exception as e:
        print(f"  ZCTA gazetteer failed: {e}")


def zip_centroid(zipc):
    ensure_zcta_loaded()
    return _zcta_cache.get(zipc.zfill(5))


def main():
    raw = load_raw()
    batch = load_batch_matches()
    print(f"raw rows: {len(raw)}, batch matches: {len(batch)}")

    unmatched = [r for r in raw if str(r.get("AHA_ID", "")).strip() not in batch]
    print(f"need retry: {len(unmatched)}")

    oneline_coords = {}
    for i, r in enumerate(unmatched):
        aha = str(r.get("AHA_ID", "")).strip()
        zip5 = str(r.get("ZIP_CODE", "")).zfill(5)
        result = oneline_lookup(r.get("ADDRESS", ""), r.get("CITY", ""), r.get("STATE", ""), zip5)
        if result:
            oneline_coords[aha] = result
        time.sleep(0.1)
        if (i + 1) % 10 == 0:
            print(f"  onelineaddress {i+1}/{len(unmatched)} — hits: {len(oneline_coords)}")
    print(f"oneline hits: {len(oneline_coords)}")

    still_missing = [r for r in unmatched if str(r.get("AHA_ID", "")).strip() not in oneline_coords]
    print(f"falling back to ZIP centroid for: {len(still_missing)}")
    zip_coords = {}
    for r in still_missing:
        aha = str(r.get("AHA_ID", "")).strip()
        zip5 = str(r.get("ZIP_CODE", "")).zfill(5)
        c = zip_centroid(zip5)
        if c:
            zip_coords[aha] = c
    print(f"zip-centroid hits: {len(zip_coords)}")

    out_fields = list(raw[0].keys()) + ["LAT", "LNG", "GEOCODE_SOURCE"]
    missing = 0
    with open(FINAL, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=out_fields)
        w.writeheader()
        for r in raw:
            aha = str(r.get("AHA_ID", "")).strip()
            if aha in batch:
                lat, lng = batch[aha]; src = "census_batch"
            elif aha in oneline_coords:
                lat, lng = oneline_coords[aha]; src = "census_oneline"
            elif aha in zip_coords:
                lat, lng = zip_coords[aha]; src = "zip_centroid"
            else:
                lat = lng = ""
                src = "none"
                missing += 1
            row = dict(r)
            row["LAT"] = lat
            row["LNG"] = lng
            row["GEOCODE_SOURCE"] = src
            w.writerow(row)
    print(f"\nwrote {FINAL} — coverage: {len(raw) - missing}/{len(raw)} ({missing} still unlocated)")


if __name__ == "__main__":
    main()
