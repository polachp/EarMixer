# The one check command: engine tests, UI checks, type check and build, shell tests. Exit 1 on the first failure.
# -Staged, for the commit hook: only what fits the staged files, nothing for docs.
# Cargo and npm, so it is a script and not a package.json entry. Touches no audio device.
param([switch]$Staged)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$files = @()
if ($Staged) {
    $files = @(git -c core.quotepath=off diff --cached --name-only --no-renames)
    if ($LASTEXITCODE -ne 0) { Write-Host 'check: cannot read the staged files'; exit 1 }
}
function Test-Touched($pattern) { -not $Staged -or @($files -match $pattern).Count -gt 0 }

function Invoke-Step($dir, $command) {
    Write-Host "== $dir> $command"
    Push-Location $dir
    try { Invoke-Expression $command; if ($LASTEXITCODE -ne 0) { Write-Host "check FAILED: $dir> $command"; exit 1 } }
    finally { Pop-Location }
}

$engine = Test-Touched '^(src/|examples/|Cargo\.)'
# The UI's checks read the shell's lib.rs too.
$ui = Test-Touched '^app/(src/|public/|index\.html|package|tsconfig|vite\.config|src-tauri/src/lib\.rs)'
# The shell is built on the engine.
$shell = Test-Touched '^(src/|Cargo\.|app/src-tauri/)'
$journeys = Test-Touched '^\.claude/skills/verify-earshotmixer/'

if ($ui -and -not (Test-Path app/node_modules)) { Write-Host 'check: run `npm ci` in app/ first'; exit 1 }
if ($journeys) { Invoke-Step . 'node .claude/skills/verify-earshotmixer/journeys.mjs' } # every journey is on a page
if ($engine) { Invoke-Step . 'cargo test --quiet' }
if ($ui) { Invoke-Step app 'npm run check'; Invoke-Step app 'npm run build' }
if ($shell) { Invoke-Step app/src-tauri 'cargo test --quiet --lib' }
Write-Host 'check passed'
