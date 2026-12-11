Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Image]::FromFile((Resolve-Path "MyLivaCopilot/US foods.jpg").Path)
$bmp = New-Object System.Drawing.Bitmap($img)

Write-Output "Image size: $($bmp.Width) x $($bmp.Height)"

# Sample corners (background)
$tl = $bmp.GetPixel(10, 10)
$tr = $bmp.GetPixel($bmp.Width - 10, 10)
$bl = $bmp.GetPixel(10, $bmp.Height - 10)
$center = $bmp.GetPixel([int]($bmp.Width / 2), [int]($bmp.Height / 2))

Write-Output "Top-Left: R=$($tl.R), G=$($tl.G), B=$($tl.B)"
Write-Output "Top-Right: R=$($tr.R), G=$($tr.G), B=$($tr.B)"
Write-Output "Bottom-Left: R=$($bl.R), G=$($bl.G), B=$($bl.B)"
Write-Output "Center: R=$($center.R), G=$($center.G), B=$($center.B)"

$bmp.Dispose()
$img.Dispose()

