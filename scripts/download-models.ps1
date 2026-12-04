$ErrorActionPreference = "Stop"
$base = "https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights"
$target = Join-Path $PSScriptRoot "..\public\models"
New-Item -ItemType Directory -Force -Path $target | Out-Null

$files = @(
  "tiny_face_detector_model-weights_manifest.json",
  "tiny_face_detector_model-shard1",
  "face_landmark_68_model-weights_manifest.json",
  "face_landmark_68_model-shard1",
  "face_recognition_model-weights_manifest.json",
  "face_recognition_model-shard1",
  "face_recognition_model-shard2"
)

foreach ($file in $files) {
  $url = "$base/$file"
  $out = Join-Path $target $file
  Write-Host "Downloading $file ..."
  Invoke-WebRequest -Uri $url -OutFile $out
}
Write-Host "Model files downloaded to public\models"
