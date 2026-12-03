param([string[]]$Dataset = @('organamnist', 'breastmnist', 'pneumoniamnist'))

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$sets = [ordered]@{
    organamnist = 'eeae80d0a227a8d099027e1b3cfd3b60'
    breastmnist = '363e4b3f8d712e9b5de15470a2aaadf1'
    pneumoniamnist = '05b46931834c231683c68f40c47b2971'
}
$out = Join-Path $root 'data/images'
[void](New-Item -ItemType Directory -Force $out)
$sha = [Security.Cryptography.SHA256]::Create()
$blank = [Convert]::ToBase64String($sha.ComputeHash([byte[]]::new(16384)))
$manifestPath = Join-Path $out 'manifest.json'
$manifest = @()
if ($Dataset.Count -lt $sets.Count -and (Test-Path -LiteralPath $manifestPath)) {
    $existing = ConvertFrom-Json -InputObject (Get-Content -LiteralPath $manifestPath -Raw)
    $manifest = @($existing | Where-Object { $_.dataset -notin $Dataset })
}
try {
    foreach ($name in $Dataset) {
        if (!$sets.Contains($name)) { throw 'Dataset desconocido' }
        $file = Join-Path $root "data/datasets/${name}_128.npz"
        if ((Get-FileHash -LiteralPath $file -Algorithm MD5).Hash -ne $sets[$name]) {
            throw "MD5 incorrecto: $name"
        }
        $zip = [IO.Compression.ZipFile]::OpenRead($file)
        try {
            $entry = $zip.GetEntry('test_images.npy')
            if (!$entry) { throw "Falta test_images.npy: $name" }
            $reader = [IO.BinaryReader]::new($entry.Open())
            try {
                $magic = $reader.ReadBytes(6)
                if ([Convert]::ToBase64String($magic) -ne 'k05VTVBZ') { throw 'Formato NPY invalido' }
                $version = $reader.ReadByte()
                [void]$reader.ReadByte()
                $headerLength = switch ($version) {
                    1 { $reader.ReadUInt16() }
                    2 { $reader.ReadUInt32() }
                    3 { $reader.ReadUInt32() }
                    default { throw "Version NPY desconocida $version" }
                }
                if ($headerLength -gt 65536) { throw 'Cabecera NPY demasiado grande' }
                $header = [Text.Encoding]::UTF8.GetString($reader.ReadBytes($headerLength))
                $shape = [regex]::Match($header, "'shape':\s*\((\d+),\s*128,\s*128(?:,\s*1)?,?\)")
                if ($header -notmatch "'descr':\s*'\|u1'" -or $header -notmatch "'fortran_order':\s*False" -or
                    !$shape.Success) { throw "Forma NPY inesperada: $header" }
                $total = [int]$shape.Groups[1].Value
                $seen = [Collections.Generic.HashSet[string]]::new()
                $count = 0
                for ($index = 0; $index -lt $total -and $count -lt 25; $index++) {
                    $pixels = $reader.ReadBytes(16384)
                    if ($pixels.Length -ne 16384) { throw 'Fila NPY truncada' }
                    $fingerprint = [Convert]::ToBase64String($sha.ComputeHash($pixels))
                    if ($fingerprint -eq $blank -or !$seen.Add($fingerprint)) { continue }
                    $count++
                    $asset = '{0}-{1:d3}.png' -f $name,$count
                    $png = Join-Path $out $asset
                    $bitmap = [Drawing.Bitmap]::new(128,128,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
                    try {
                        for ($y = 0; $y -lt 128; $y++) {
                            for ($x = 0; $x -lt 128; $x++) {
                                $v = [int]$pixels[$y * 128 + $x]
                                $bitmap.SetPixel($x,$y,[Drawing.Color]::FromArgb($v,$v,$v))
                            }
                        }
                        $bitmap.Save($png,[Drawing.Imaging.ImageFormat]::Png)
                    } finally { $bitmap.Dispose() }
                    $manifest += [ordered]@{ file=$asset; dataset=$name; split='test'; index=$index; sha256=(Get-FileHash -LiteralPath $png -Algorithm SHA256).Hash.ToLowerInvariant() }
                }
                if ($count -ne 25) { throw "Cantidad insuficiente: $name" }
                Write-Output "$name MD5 oficial correcto, $count PNG distintos de 128 por 128"
            } finally { $reader.Dispose() }
        } finally { $zip.Dispose() }
    }
    $json = ConvertTo-Json -InputObject @($manifest | Sort-Object file)
    [IO.File]::WriteAllText((Join-Path $out 'manifest.json'),$json + [Environment]::NewLine,[Text.UTF8Encoding]::new($false))
} finally { $sha.Dispose() }
