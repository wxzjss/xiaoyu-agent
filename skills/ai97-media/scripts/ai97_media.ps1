$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
$env:AI97_MEDIA_OUTPUT_DIR = 'C:\Users\35453\.workbuddy\skills\ai97-media\output'
$env:AI97_MEDIA_TOKEN_FILE = 'C:\Users\35453\AppData\Roaming\AI97Client\media_mcp_token'
$result = Join-Path $env:AI97_MEDIA_OUTPUT_DIR ('result-' + [guid]::NewGuid().ToString('N') + '.json')
$env:AI97_MEDIA_RESULT_FILE = $result
$code = 1
try {
  $captured = & 'D:\AI97\AI97Media.exe'  @args
  $code = $LASTEXITCODE
  if ($null -ne $captured) { $captured | Write-Output }
  elseif (Test-Path $result) { Get-Content $result -Raw -Encoding UTF8 }
  else { Write-Output '{"ok":false,"error":"AI97 media executor returned no output"}'; if ($code -eq 0) { $code = 1 } }
} catch {
  Write-Output (@{ok=$false;error=$_.Exception.Message} | ConvertTo-Json -Compress)
  $code = 1
} finally { Remove-Item $result -ErrorAction SilentlyContinue }
exit $code
