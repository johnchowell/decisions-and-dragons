#!/usr/bin/env pwsh
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$venvPython = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
$venvPythonUnix = Join-Path $PSScriptRoot ".venv/bin/python"

if (Test-Path $venvPython) {
    & $venvPython -m decisions_and_dragons @args
} elseif (Test-Path $venvPythonUnix) {
    & $venvPythonUnix -m decisions_and_dragons @args
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 -m decisions_and_dragons @args
} elseif (Get-Command python3 -ErrorAction SilentlyContinue) {
    & python3 -m decisions_and_dragons @args
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    & python -m decisions_and_dragons @args
} else {
    Write-Error "Python 3.10+ is required. Install Python and try again."
    exit 1
}
