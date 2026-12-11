Add-Type -AssemblyName System.Drawing

$srcPath = (Resolve-Path "MyLivaCopilot/US foods.jpg").Path
$srcImg = [System.Drawing.Image]::FromFile($srcPath)
$srcBmp = New-Object System.Drawing.Bitmap($srcImg)

$width = $srcBmp.Width
$height = $srcBmp.Height

# Find bounding box of foreground (non-background pixels)
# Background is roughly R > 210, G > 210, B > 210
$minX = $width
$maxX = 0
$minY = $height
$maxY = 0

for ($y = 0; $y -lt $height; $y++) {
    for ($x = 0; $x -lt $width; $x++) {
        $p = $srcBmp.GetPixel($x, $y)
        # Foreground is anything where it's not the flat grey background
        $isBg = ($p.R -gt 215 -and $p.G -gt 215 -and $p.B -gt 215)
        if (-not $isBg) {
            if ($x -lt $minX) { $minX = $x }
            if ($x -gt $maxX) { $maxX = $x }
            if ($y -lt $minY) { $minY = $y }
            if ($y -gt $maxY) { $maxY = $y }
        }
    }
}

Write-Output "Logo bounding box: ($minX, $minY) to ($maxX, $maxY)"
$logoWidth = $maxX - $minX + 1
$logoHeight = $maxY - $minY + 1
Write-Output "Logo size: $logoWidth x $logoHeight"

# Target 32x32 outline icon
# Standard Teams outline icon has padding: 28x28 or 26x26 inner icon centered in 32x32
$targetDim = 32
$targetInner = 26
$scale = [Math]::Min($targetInner / $logoWidth, $targetInner / $logoHeight)
$scaledW = [int]($logoWidth * $scale)
$scaledH = [int]($logoHeight * $scale)

$offsetX = [int](($targetDim - $scaledW) / 2)
$offsetY = [int](($targetDim - $scaledH) / 2)

Write-Output "Scaled size: $scaledW x $scaledH, Offset: ($offsetX, $offsetY)"

$outlineBmp = New-Object System.Drawing.Bitmap(32, 32, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

# Initialize all pixels to 100% transparent (0, 255, 255, 255)
for ($y = 0; $y -lt 32; $y++) {
    for ($x = 0; $x -lt 32; $x++) {
        $outlineBmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 255, 255, 255))
    }
}

# Supersample each target pixel from the source bounding box
for ($ty = 0; $ty -lt $scaledH; $ty++) {
    for ($tx = 0; $tx -lt $scaledW; $tx++) {
        $outX = $offsetX + $tx
        $outY = $offsetY + $ty
        
        $srcStartX = [int]($minX + ($tx / $scale))
        $srcEndX = [int]($minX + (($tx + 1) / $scale))
        $srcStartY = [int]($minY + ($ty / $scale))
        $srcEndY = [int]($minY + (($ty + 1) / $scale))
        
        $fgCount = 0
        $totalCount = 0
        
        for ($sy = $srcStartY; $sy -lt $srcEndY; $sy++) {
            if ($sy -ge $height) { continue }
            for ($sx = $srcStartX; $sx -lt $srcEndX; $sx++) {
                if ($sx -ge $width) { continue }
                $p = $srcBmp.GetPixel($sx, $sy)
                $isBg = ($p.R -gt 215 -and $p.G -gt 215 -and $p.B -gt 215)
                if (-not $isBg) {
                    $fgCount++
                }
                $totalCount++
            }
        }
        
        if ($totalCount -gt 0) {
            $coverage = $fgCount / $totalCount
            # Threshold to make a solid clean outline (avoid fuzzy faint edges)
            if ($coverage -gt 0.3) {
                # Map coverage to alpha: pure white (255, 255, 255) with alpha
                $alpha = [int]([Math]::Min(255, [Math]::Max(140, $coverage * 255)))
                $color = [System.Drawing.Color]::FromArgb($alpha, 255, 255, 255)
                $outlineBmp.SetPixel($outX, $outY, $color)
            }
        }
    }
}

# Verify every single pixel
$invalidCount = 0
for ($y = 0; $y -lt 32; $y++) {
    for ($x = 0; $x -lt 32; $x++) {
        $pix = $outlineBmp.GetPixel($x, $y)
        if ($pix.A -gt 0) {
            if ($pix.R -ne 255 -or $pix.G -ne 255 -or $pix.B -ne 255) {
                $invalidCount++
                Write-Output "INVALID pixel at ($x, $y): A=$($pix.A), R=$($pix.R), G=$($pix.G), B=$($pix.B)"
            }
        }
    }
}

Write-Output "Verification: Invalid non-white pixels: $invalidCount"

if ($invalidCount -eq 0) {
    # Save outline.png to all target locations
    $targets = @(
        "TeamsVQA/teams-app-package/outline.png",
        "TeamsVQA/ACT FAST IT HELP/outline.png",
        "ACT FAST IT HELP/outline.png",
        "outline.png"
    )
    foreach ($t in $targets) {
        $outlineBmp.Save($t, [System.Drawing.Imaging.ImageFormat]::Png)
        Write-Output "Saved compliant outline.png to: $t"
    }
}

$outlineBmp.Dispose()
$srcBmp.Dispose()
$srcImg.Dispose()

