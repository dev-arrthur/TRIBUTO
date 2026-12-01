#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$settingsPath = Join-Path $PSScriptRoot 'settings.json'
$secretPath = Join-Path $PSScriptRoot 'agent-token.dpapi'
$settings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
$null = New-Item -ItemType Directory -Path $settings.LogsDir -Force
$logFile = Join-Path $settings.LogsDir ('agent-{0:yyyy-MM-dd}.log' -f (Get-Date))
$tokenBytes = $null
$questorTokenBytes = $null
$questorTokenEnv = $null
try {
    Add-Type -AssemblyName System.Security
    $protectedToken = [IO.File]::ReadAllBytes($secretPath)
    $entropy = [Text.Encoding]::UTF8.GetBytes('TRIBUTO-AGENT-V1')
    $tokenBytes = [Security.Cryptography.ProtectedData]::Unprotect(
        $protectedToken, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine
    )
    $env:AGENT_TOKEN = [Text.Encoding]::UTF8.GetString($tokenBytes)
    $env:API_BASE_URL = $settings.ApiBaseUrl
    $env:AGENT_STATE_DIR = $settings.StateDir
    Remove-Item Env:\AGENT_ADN_CONFIG -ErrorAction SilentlyContinue
    if ($settings.PSObject.Properties['AdnConfigFile'] -and $settings.AdnConfigFile) {
        $env:AGENT_ADN_CONFIG = $settings.AdnConfigFile
    }
    Remove-Item Env:\AGENT_QUESTOR_CONFIG -ErrorAction SilentlyContinue
    if ($settings.PSObject.Properties['QuestorConfigFile'] -and $settings.QuestorConfigFile) {
        $env:AGENT_QUESTOR_CONFIG = $settings.QuestorConfigFile
        $questorConfig = Get-Content -LiteralPath $settings.QuestorConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $questorSecretPath = Join-Path $PSScriptRoot 'questor-token.dpapi'
        if (Test-Path -LiteralPath $questorSecretPath -PathType Leaf) {
            $questorEntropy = [Text.Encoding]::UTF8.GetBytes('TRIBUTO-QUESTOR-V1')
            $questorTokenBytes = [Security.Cryptography.ProtectedData]::Unprotect(
                [IO.File]::ReadAllBytes($questorSecretPath), $questorEntropy, [Security.Cryptography.DataProtectionScope]::LocalMachine
            )
            $questorSecret = [Text.Encoding]::UTF8.GetString($questorTokenBytes) | ConvertFrom-Json
            $configuredTokenEnv = 'QUESTOR_DESKTOP_TOKEN'
            if ($questorConfig.desktop.PSObject.Properties['tokenEnv']) { $configuredTokenEnv = $questorConfig.desktop.tokenEnv }
            if ($questorSecret.version -ne 1 -or $questorSecret.tokenEnv -cnotmatch '^QUESTOR_[A-Z0-9_]{1,71}$' -or
                $questorSecret.tokenEnv -cne $configuredTokenEnv -or $questorSecret.baseUrl -cne $questorConfig.desktop.baseUrl) {
                throw 'Credencial Questor não corresponde à configuração instalada.'
            }
            $questorTokenEnv = $questorSecret.tokenEnv
            [Environment]::SetEnvironmentVariable($questorTokenEnv, [string]$questorSecret.token, 'Process')
            $questorSecret.token = $null
        }
    }
    if ($settings.PSObject.Properties['FiscalInbox']) {
        $env:AGENT_FISCAL_INBOX = $settings.FiscalInbox
    }
    if ($settings.PSObject.Properties['ConsultationDirectory']) {
        $env:AGENT_CONSULTATION_DIR = $settings.ConsultationDirectory
    }
    & $settings.NodePath $settings.AgentPath *>> $logFile
    $exitCode = $LASTEXITCODE
    if ($null -eq $exitCode) { $exitCode = 1 }
} catch {
    # Never include exception details: they may contain a URL or secret-bearing context.
    Add-Content -LiteralPath $logFile -Value ('{0:o} Agente não iniciou; confira configuração e permissões.' -f (Get-Date))
    $exitCode = 1
} finally {
    Remove-Item Env:\AGENT_ADN_CONFIG -ErrorAction SilentlyContinue
    Remove-Item Env:\AGENT_QUESTOR_CONFIG -ErrorAction SilentlyContinue
    Remove-Item Env:\AGENT_FISCAL_INBOX -ErrorAction SilentlyContinue
    Remove-Item Env:\AGENT_CONSULTATION_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:\AGENT_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:\API_BASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:\AGENT_STATE_DIR -ErrorAction SilentlyContinue
    if ($tokenBytes) { [Array]::Clear($tokenBytes, 0, $tokenBytes.Length) }
    if ($questorTokenEnv) { [Environment]::SetEnvironmentVariable($questorTokenEnv, $null, 'Process') }
    if ($questorTokenBytes) { [Array]::Clear($questorTokenBytes, 0, $questorTokenBytes.Length) }
}
exit $exitCode
