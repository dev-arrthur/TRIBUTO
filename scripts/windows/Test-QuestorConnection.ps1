#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$QuestorConfigFile,

    [string]$Action,
    [string]$NodePath
)

# Read-only nWeb discovery. This helper does not start Questor, publish notes,
# or need a TRIBUTO agent token. Windows execution still requires local testing.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($QuestorConfigFile -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)' -or
    -not (Test-Path -LiteralPath $QuestorConfigFile -PathType Leaf)) {
    throw 'QuestorConfigFile deve indicar um arquivo JSON existente por caminho absoluto.'
}
$QuestorConfigFile = [IO.Path]::GetFullPath($QuestorConfigFile)
$configFile = Get-Item -LiteralPath $QuestorConfigFile -Force
if (($configFile.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $configFile.Length -gt 1048576) {
    throw 'A configuração Questor deve ser um JSON regular de até 1 MB.'
}
$configJson = Get-Content -LiteralPath $QuestorConfigFile -Raw -Encoding UTF8
if ($configJson -match '"(?:token|TokenApi|password|senha|secret|apiKey)"\s*:') {
    throw 'Remova senhas e tokens do JSON Questor; use somente tokenEnv.'
}
try { $config = $configJson | ConvertFrom-Json }
catch { throw 'O arquivo Questor não contém um JSON válido.' }
if (-not $config.PSObject.Properties['version'] -or $config.version -ne 1 -or
    -not $config.PSObject.Properties['provider'] -or $config.provider -cne 'desktop' -or
    -not $config.PSObject.Properties['desktop'] -or -not $config.desktop) {
    throw 'Use a configuração Questor versão 1 com provider desktop.'
}
$tokenEnv = 'QUESTOR_DESKTOP_TOKEN'
if ($config.desktop.PSObject.Properties['tokenEnv']) { $tokenEnv = $config.desktop.tokenEnv }
if ($null -ne $tokenEnv -and $tokenEnv -cnotmatch '^QUESTOR_[A-Z0-9_]{1,71}$') {
    throw 'tokenEnv deve ser nulo ou um nome iniciado por QUESTOR_, como QUESTOR_DESKTOP_TOKEN.'
}
if ($Action -and $Action -cnotmatch '^[A-Za-z][A-Za-z0-9_.]{0,159}$') {
    throw 'Informe apenas o nome interno da consulta em Action.'
}

if (-not $NodePath) { $NodePath = (Get-Command node.exe -ErrorAction Stop).Source }
$NodePath = [IO.Path]::GetFullPath($NodePath)
if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'node.exe não encontrado.' }
$nodeVersion = (& $NodePath --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 20) {
    throw 'Instale Node.js 20 ou superior.'
}
$agentPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\src\agent\agent.mjs'))
if (-not (Test-Path -LiteralPath $agentPath -PathType Leaf)) {
    throw 'Execute este diagnóstico a partir de um checkout completo do TRIBUTO.'
}

$previousConfig = [Environment]::GetEnvironmentVariable('AGENT_QUESTOR_CONFIG', 'Process')
$previousToken = $null
if ($tokenEnv) { $previousToken = [Environment]::GetEnvironmentVariable($tokenEnv, 'Process') }
$tokenBstr = [IntPtr]::Zero
$plainToken = $null
try {
    if ($tokenEnv -and [string]::IsNullOrEmpty($previousToken)) {
        Write-Host 'Digite o TokenApi do nWeb. Ele será usado somente neste diagnóstico local e não será salvo.'
        $secureToken = Read-Host 'TokenApi Questor Desktop' -AsSecureString
        $tokenBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
        $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenBstr)
        if (-not $plainToken -or $plainToken.Length -gt 512 -or $plainToken -match '[\x00-\x20\x7f]') {
            throw 'O TokenApi Questor deve conter de 1 a 512 caracteres, sem espaços ou controles.'
        }
        [Environment]::SetEnvironmentVariable($tokenEnv, $plainToken, 'Process')
        $plainToken = $null
    }
    [Environment]::SetEnvironmentVariable('AGENT_QUESTOR_CONFIG', $QuestorConfigFile, 'Process')
    $discoveryArguments = @($agentPath, '--questor-discover')
    if ($Action) { $discoveryArguments += $Action }
    & $NodePath @discoveryArguments
    if ($LASTEXITCODE -ne 0) {
        throw 'O diagnóstico não confirmou a conexão nWeb. Confira o código informado e a configuração local.'
    }
} finally {
    [Environment]::SetEnvironmentVariable('AGENT_QUESTOR_CONFIG', $previousConfig, 'Process')
    if ($tokenEnv) { [Environment]::SetEnvironmentVariable($tokenEnv, $previousToken, 'Process') }
    if ($tokenBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenBstr) }
    $plainToken = $null
    $previousToken = $null
}
