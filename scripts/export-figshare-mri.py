"""Convert only the pixel arrays of 25 Figshare MRI slices into grayscale PNG."""
import hashlib
import io
import json
import re
from pathlib import Path
from zipfile import ZipFile

import h5py
import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[1]
archive = root / "data/datasets/figshare-brain-mri.zip"
output = root / "data/images"
expected_md5 = "74b949ad33f042e6e103523091cd1428"
with archive.open("rb") as source:
    if hashlib.file_digest(source, "md5").hexdigest() != expected_md5:
        raise ValueError("El ZIP no coincide con el MD5 oficial de Figshare.")

entries = []
seen = set()
with ZipFile(archive) as source:
    members = sorted(
        (name for name in source.namelist() if re.fullmatch(r"\d+\.mat", Path(name).name)),
        key=lambda name: int(Path(name).stem),
    )
    if len(members) < 25:
        raise ValueError("El ZIP no contiene suficientes cortes MATLAB.")
    # Espaciar la selección por el archivo para evitar tomar una sola serie consecutiva.
    chosen = list(range(0, len(members), len(members) // 25))
    remaining = sorted(set(range(len(members))) - set(chosen))
    for position in chosen + remaining:
        with h5py.File(io.BytesIO(source.read(members[position])), "r") as mat:
            pixels = np.asarray(mat["cjdata/image"], dtype=np.float32).T
        if pixels.ndim != 2 or not np.isfinite(pixels).all():
            continue
        low, high = float(pixels.min()), float(pixels.max())
        if high <= low:
            continue
        grayscale = np.rint((pixels - low) * (255 / (high - low))).astype(np.uint8)
        fingerprint = hashlib.sha256(grayscale.tobytes()).digest()
        if fingerprint in seen:
            continue
        seen.add(fingerprint)
        name = f"rm-sim-{len(entries) + 1:03}.png"
        buffer = io.BytesIO()
        image = Image.fromarray(grayscale)
        image.save(buffer, format="PNG", optimize=True)
        entries.append((name, buffer.getvalue()))
        if len(entries) == 25:
            break

if len(entries) != 25:
    raise ValueError("No se pudieron extraer 25 cortes diferentes.")
manifest_file = output / "manifest.json"
manifest = [row for row in json.loads(manifest_file.read_text(encoding="utf-8"))
            if row["dataset"] != "figshare-brain-mri"]
for name, png in entries:
    (output / name).write_bytes(png)
    manifest.append({"file": name, "dataset": "figshare-brain-mri", "sha256": hashlib.sha256(png).hexdigest()})
manifest.sort(key=lambda row: row["file"])
manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("25 PNG de RM, sin copiar metadatos ni identificadores de origen.")
