#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$ApiBaseUrl,

    [string]$InstallRoot = (Join-Path $env:ProgramData 'TRIBUTO'),
    [string]$TaskName = 'TRIBUTO Agent',
    [AllowEmptyString()][string]$AdnConfigFile,
    [AllowEmptyString()][string]$QuestorConfigFile,
    [switch]$ReplaceQuestorToken,
    [string]$ConsultationDirectory,
    [string]$FiscalInbox,
    [string]$NodePath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Set-ExactAcl {
    param(
        [Parameter(Mandatory = $true)][string]$Target,
        [bool]$ServiceWritable = $false
    )
    $item = Get-Item -LiteralPath $Target -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Reparse point não permitido em $Target"
    }
    $acl = Get-Acl -LiteralPath $Target
    # Remove inherited *and* explicit entries, including unknown SIDs left by
    # an earlier installation. /grant:r alone would retain those grants.
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($rule in @($acl.Access)) { $acl.PurgeAccessRules($rule.IdentityReference) }

    $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $admins = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $localService = [Security.Principal.SecurityIdentifier]::new('S-1-5-19')
    $acl.SetOwner($admins)
    $inherit = [Security.AccessControl.InheritanceFlags]::None
    if ($item.PSIsContainer) {
        $inherit = ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit)
    }
    $propagate = [Security.AccessControl.PropagationFlags]::None
    $allow = [Security.AccessControl.AccessControlType]::Allow
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $system, [Security.AccessControl.FileSystemRights]::FullControl, $inherit, $propagate, $allow
    ))
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $admins, [Security.AccessControl.FileSystemRights]::FullControl, $inherit, $propagate, $allow
    ))
    $serviceRights = [Security.AccessControl.FileSystemRights]::ReadAndExecute
    if ($ServiceWritable) { $serviceRights = [Security.AccessControl.FileSystemRights]::Modify }
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $localService, $serviceRights, $inherit, $propagate, $allow
    ))
    Set-Acl -LiteralPath $Target -AclObject $acl
}

function Protect-InstallTree {
    param([string]$Root, [string]$State, [string]$Logs)
    Set-ExactAcl -Target $Root
    $statePrefix = $State.TrimEnd([char[]]@('\', '/')) + '\'
    $logsPrefix = $Logs.TrimEnd([char[]]@('\', '/')) + '\'
    $pending = [Collections.Generic.Stack[string]]::new()
    $pending.Push($Root)
    while ($pending.Count -gt 0) {
        $directory = $pending.Pop()
        foreach ($item in (Get-ChildItem -LiteralPath $directory -Force)) {
            $name = $item.FullName
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Reparse point não permitido em $name"
            }
            $writable = ($name -ieq $State -or $name -ieq $Logs -or
                $name.StartsWith($statePrefix, [StringComparison]::OrdinalIgnoreCase) -or
                $name.StartsWith($logsPrefix, [StringComparison]::OrdinalIgnoreCase))
            Set-ExactAcl -Target $name -ServiceWritable $writable
            if ($item.PSIsContainer) { $pending.Push($name) }
        }
    }
}

function Install-AdnRuntime {
    param([string]$Directory, [string]$Connector, [string]$Node)
    $npmCli = Join-Path (Split-Path $Node) 'node_modules\npm\bin\npm-cli.js'
    if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) {
        throw 'Para habilitar o ADN, instale a distribuição do Node.js com npm ao lado de node.exe.'
    }
    $lockDir = Join-Path $PSScriptRoot 'adn-dependencies'
    $stage = Join-Path $Directory ('adn-stage-' + [Guid]::NewGuid().ToString('N'))
    $previous = Join-Path $Directory ('adn-previous-' + [Guid]::NewGuid().ToString('N'))
    $modules = Join-Path $Directory 'node_modules'
    $null = New-Item -ItemType Directory -Path $stage
    try {
        foreach ($name in @('package.json', 'package-lock.json')) {
            Copy-Item -LiteralPath (Join-Path $lockDir $name) -Destination $stage
        }
        Copy-Item -LiteralPath $Connector -Destination $stage
        Push-Location -LiteralPath $stage
        try {
            & $Node $npmCli ci --ignore-scripts --omit=dev --no-audit --no-fund --no-bin-links
            if ($LASTEXITCODE -ne 0) { throw 'Não foi possível instalar as dependências XML do ADN.' }
            & $Node (Join-Path $stage 'adn-connector.mjs')
            if ($LASTEXITCODE -ne 0) { throw 'O conector ADN não carregou com as dependências instaladas.' }
        } finally { Pop-Location }

        if (Test-Path -LiteralPath $modules) { Move-Item -LiteralPath $modules -Destination $previous }
        try {
            Move-Item -LiteralPath (Join-Path $stage 'node_modules') -Destination $modules
        } catch {
            if (Test-Path -LiteralPath $previous) { Move-Item -LiteralPath $previous -Destination $modules }
            throw
        }
        Copy-Item -LiteralPath (Join-Path $stage 'adn-connector.mjs') -Destination $Directory -Force
        if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Force -Recurse }
    } finally { Remove-Item -LiteralPath $stage -Recurse -Force }
}

$apiUri = $null
if (-not [Uri]::TryCreate($ApiBaseUrl, [UriKind]::Absolute, [ref]$apiUri) -or
    $apiUri.Scheme -ne 'https' -or
    $apiUri.AbsolutePath -ne '/' -or
    $apiUri.Query -or $apiUri.Fragment -or $apiUri.UserInfo) {
    throw 'ApiBaseUrl deve ser a origem HTTPS da API, sem caminho, consulta ou credenciais.'
}
$ApiBaseUrl = $apiUri.GetLeftPart([UriPartial]::Authority)

if (-not $NodePath) { $NodePath = (Get-Command node.exe -ErrorAction Stop).Source }
$NodePath = [IO.Path]::GetFullPath($NodePath)
if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'node.exe não encontrado.' }
$nodeVersion = (& $NodePath --version).Trim()
if ($nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 20) { throw 'Instale Node.js 20 ou superior.' }

$sourceAgent = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\src\agent\agent.mjs'))
$sourceValidation = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\src\api\validation.mjs'))
$sourceRunner = Join-Path $PSScriptRoot 'Run-TributoAgent.ps1'
if (-not (Test-Path -LiteralPath $sourceAgent -PathType Leaf) -or
    -not (Test-Path -LiteralPath $sourceValidation -PathType Leaf) -or
    -not (Test-Path -LiteralPath $sourceRunner -PathType Leaf)) {
    throw 'Execute este instalador a partir de um checkout completo do TRIBUTO.'
}

Write-Host 'Digite o token individual criado no painel TRIBUTO. Ele não aparecerá na tela.'
$secureToken = Read-Host 'Token do agente' -AsSecureString
$tokenBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
$plainToken = $null
$tokenBytes = $null
$questorTokenBytes = $null
$questorTokenBstr = [IntPtr]::Zero
$plainQuestorToken = $null
try {
    $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenBstr)
    if ($plainToken -cnotmatch '^[A-Za-z0-9._~-]{32,256}$') { throw 'O token não tem o formato esperado.' }
    # Fail before changing the scheduled task if the URL or token cannot authenticate.
    $headers = @{ Authorization = "Bearer $plainToken" }
    $preflight = Invoke-WebRequest -Uri "$ApiBaseUrl/v1/agent/jobs" -Method Get -Headers $headers `
        -TimeoutSec 20 -MaximumRedirection 0 -UseBasicParsing
    if ([int]$preflight.StatusCode -ne 200 -or $preflight.Headers['Content-Type'] -notlike 'application/json*') {
        throw 'A API não confirmou o token do agente com resposta JSON 200.'
    }
    $headers.Clear()

    $InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
    if ($InstallRoot -notmatch '^[A-Za-z]:\\' -or
        [IO.Path]::GetFileName($InstallRoot.TrimEnd([char[]]@('\', '/'))) -ine 'TRIBUTO') {
        throw 'InstallRoot deve ser uma pasta local chamada TRIBUTO (ex.: C:\ProgramData\TRIBUTO).'
    }
    $binDir = Join-Path $InstallRoot 'bin'
    $stateDir = Join-Path $InstallRoot 'state'
    $logsDir = Join-Path $InstallRoot 'logs'
    $null = New-Item -ItemType Directory -Path $InstallRoot -Force
    # Restrict the parent before creating any token-bearing file. DPAPI
    # LocalMachine relies on this ACL to limit which accounts can read it.
    Protect-InstallTree -Root $InstallRoot -State $stateDir -Logs $logsDir
    $agentBinDir = Join-Path $binDir 'agent'
    $apiBinDir = Join-Path $binDir 'api'
    $integrationsBinDir = Join-Path $binDir 'integrations'
    foreach ($directory in @($binDir, $agentBinDir, $apiBinDir, $integrationsBinDir, $stateDir, $logsDir)) {
        $null = New-Item -ItemType Directory -Path $directory -Force
    }

    $settingsPath = Join-Path $InstallRoot 'settings.json'
    $priorSettings = $null
    if (Test-Path -LiteralPath $settingsPath) {
        $priorSettings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    if (-not $PSBoundParameters.ContainsKey('AdnConfigFile') -and $priorSettings -and $priorSettings.PSObject.Properties['AdnConfigFile']) {
        $AdnConfigFile = $priorSettings.AdnConfigFile
    }
    if (-not $PSBoundParameters.ContainsKey('QuestorConfigFile') -and $priorSettings -and $priorSettings.PSObject.Properties['QuestorConfigFile']) {
        $QuestorConfigFile = $priorSettings.QuestorConfigFile
    }
    if ($AdnConfigFile) {
        if ($AdnConfigFile -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)' -or
            -not (Test-Path -LiteralPath $AdnConfigFile -PathType Leaf)) {
            throw 'AdnConfigFile deve indicar um arquivo existente por caminho absoluto.'
        }
        $AdnConfigFile = [IO.Path]::GetFullPath($AdnConfigFile)
        Install-AdnRuntime -Directory $agentBinDir -Connector (Join-Path (Split-Path $sourceAgent) 'adn-connector.mjs') -Node $NodePath
    }

    $questorSecretPath = Join-Path $InstallRoot 'questor-token.dpapi'
    if ($QuestorConfigFile) {
        if ($QuestorConfigFile -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)' -or
            -not (Test-Path -LiteralPath $QuestorConfigFile -PathType Leaf)) {
            throw 'QuestorConfigFile deve indicar um arquivo JSON existente por caminho absoluto.'
        }
        $QuestorConfigFile = [IO.Path]::GetFullPath($QuestorConfigFile)
        $questorInput = Get-Item -LiteralPath $QuestorConfigFile -Force
        if (($questorInput.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $questorInput.Length -gt 1048576) {
            throw 'A configuração Questor deve ser um JSON regular de até 1 MB.'
        }
        $questorJson = Get-Content -LiteralPath $QuestorConfigFile -Raw -Encoding UTF8
        # Secrets belong to DPAPI, never the JSON copied into the installation.
        if ($questorJson -match '"(?:token|TokenApi|password|senha|secret|apiKey)"\s*:') {
            throw 'Remova senhas e tokens do JSON Questor; use somente tokenEnv.'
        }
        try { $questorConfig = $questorJson | ConvertFrom-Json }
        catch { throw 'O arquivo Questor não contém um JSON válido.' }
        if (-not $questorConfig.PSObject.Properties['version'] -or $questorConfig.version -ne 1 -or
            -not $questorConfig.PSObject.Properties['provider'] -or $questorConfig.provider -cne 'desktop' -or
            -not $questorConfig.PSObject.Properties['desktop'] -or -not $questorConfig.desktop) {
            throw 'Use a configuração Questor versão 1 com provider desktop. A leitura ZEN ainda exige contrato homologado.'
        }
        $questorDesktop = $questorConfig.desktop
        if (-not $questorDesktop.PSObject.Properties['baseUrl'] -or -not $questorDesktop.baseUrl) {
            throw 'Informe desktop.baseUrl na configuração Questor.'
        }
        $questorTokenEnv = 'QUESTOR_DESKTOP_TOKEN'
        if ($questorDesktop.PSObject.Properties['tokenEnv']) { $questorTokenEnv = $questorDesktop.tokenEnv }
        if ($null -ne $questorTokenEnv -and $questorTokenEnv -cnotmatch '^QUESTOR_[A-Z0-9_]{1,71}$') {
            throw 'tokenEnv deve ser nulo ou um nome de variável iniciado por QUESTOR_, como QUESTOR_DESKTOP_TOKEN.'
        }
        $headers = @{ Authorization = "Bearer $plainToken" }
        try {
            $questorPreflight = Invoke-WebRequest -Uri "$ApiBaseUrl/v1/agent/questor/jobs?provider=desktop" -Method Get -Headers $headers `
                -TimeoutSec 20 -MaximumRedirection 0 -UseBasicParsing
            if ([int]$questorPreflight.StatusCode -ne 200 -or $questorPreflight.Headers['Content-Type'] -notlike 'application/json*') {
                throw 'A API ainda não confirmou a rota do coletor Questor.'
            }
        } finally { $headers.Clear() }

        if ($null -ne $questorTokenEnv) {
            $needQuestorToken = $ReplaceQuestorToken -or $PSBoundParameters.ContainsKey('QuestorConfigFile') -or
                -not (Test-Path -LiteralPath $questorSecretPath -PathType Leaf)
            if ($needQuestorToken) {
                Write-Host 'Digite o TokenApi do nWeb. Ele ficará cifrado localmente e não será enviado ao painel.'
                $secureQuestorToken = Read-Host 'TokenApi Questor Desktop' -AsSecureString
                $questorTokenBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureQuestorToken)
                $plainQuestorToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($questorTokenBstr)
                if (-not $plainQuestorToken -or $plainQuestorToken.Length -gt 512 -or $plainQuestorToken -match '[\x00-\x20\x7f]') {
                    throw 'O TokenApi Questor deve conter de 1 a 512 caracteres, sem espaços ou controles.'
                }
                Add-Type -AssemblyName System.Security
                $questorSecret = [ordered]@{ version = 1; tokenEnv = $questorTokenEnv; baseUrl = $questorDesktop.baseUrl; token = $plainQuestorToken }
                $questorTokenBytes = [Text.Encoding]::UTF8.GetBytes(($questorSecret | ConvertTo-Json -Compress))
                $questorEntropy = [Text.Encoding]::UTF8.GetBytes('TRIBUTO-QUESTOR-V1')
                $protectedQuestorToken = [Security.Cryptography.ProtectedData]::Protect(
                    $questorTokenBytes, $questorEntropy, [Security.Cryptography.DataProtectionScope]::LocalMachine
                )
                [IO.File]::WriteAllBytes($questorSecretPath, $protectedQuestorToken)
                $questorSecret.token = $null
                $plainQuestorToken = $null
            }
        } elseif (Test-Path -LiteralPath $questorSecretPath) {
            Remove-Item -LiteralPath $questorSecretPath -Force
        }
        $installedQuestorConfig = Join-Path $InstallRoot 'questor-config.json'
        if ($QuestorConfigFile -ine $installedQuestorConfig) {
            Copy-Item -LiteralPath $QuestorConfigFile -Destination $installedQuestorConfig -Force
        }
        $QuestorConfigFile = $installedQuestorConfig
    } elseif ($PSBoundParameters.ContainsKey('QuestorConfigFile')) {
        # Explicitly disabling the connector removes its local credential only.
        Remove-Item -LiteralPath $questorSecretPath -Force -ErrorAction SilentlyContinue
    }

    $agentPath = Join-Path $agentBinDir 'agent.mjs'
    $runnerPath = Join-Path $InstallRoot 'Run-TributoAgent.ps1'
    Copy-Item -LiteralPath (Join-Path (Split-Path $sourceAgent) 'adn-runner.mjs') -Destination $agentBinDir -Force
    Copy-Item -LiteralPath $sourceAgent -Destination $agentPath -Force
    foreach ($moduleName in @('consultation-inbox.mjs','fiscal-inbox.mjs','provider-export.mjs','questor-runner.mjs','questor-desktop.mjs')) {
        Copy-Item -LiteralPath (Join-Path (Split-Path $sourceAgent) $moduleName) -Destination $agentBinDir -Force
    }
    Copy-Item -LiteralPath $sourceValidation -Destination (Join-Path $apiBinDir 'validation.mjs') -Force
    Copy-Item -LiteralPath (Join-Path (Split-Path $sourceValidation) '..\integrations\questor-validation.mjs') -Destination $integrationsBinDir -Force
    Copy-Item -LiteralPath $sourceRunner -Destination $runnerPath -Force
    # Check module resolution from the installed layout, before registering
    # a task that would otherwise restart forever with ERR_MODULE_NOT_FOUND.
    & $NodePath $agentPath --help | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'O agente instalado não iniciou; verifique os arquivos em bin.' }

    $settings = [ordered]@{
        ApiBaseUrl = $ApiBaseUrl
        AdnConfigFile = $AdnConfigFile
        QuestorConfigFile = $QuestorConfigFile
        NodePath = $NodePath
        AgentPath = $agentPath
        StateDir = $stateDir
        LogsDir = $logsDir
    }
    foreach ($folderSetting in @('ConsultationDirectory','FiscalInbox')) {
        if ($PSBoundParameters.ContainsKey($folderSetting)) {
            $folder = $PSBoundParameters[$folderSetting]
            if ($folder -and -not [IO.Path]::IsPathRooted($folder)) {
                throw "$folderSetting deve ser um caminho absoluto para as exportações."
            }
            $settings[$folderSetting] = $folder
        } elseif ($priorSettings -and $priorSettings.PSObject.Properties[$folderSetting]) {
            $settings[$folderSetting] = $priorSettings.$folderSetting
        }
    }
    $settings | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $settingsPath -Encoding UTF8

    Add-Type -AssemblyName System.Security
    $tokenBytes = [Text.Encoding]::UTF8.GetBytes($plainToken)
    $entropy = [Text.Encoding]::UTF8.GetBytes('TRIBUTO-AGENT-V1')
    $protectedToken = [Security.Cryptography.ProtectedData]::Protect(
        $tokenBytes, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine
    )
    $secretPath = Join-Path $InstallRoot 'agent-token.dpapi'
    [IO.File]::WriteAllBytes($secretPath, $protectedToken)

    # Config/code/secret: read by LocalService, writable only by SYSTEM/admins.
    # State/queue/logs: write by LocalService, kept out of the repository.
    Protect-InstallTree -Root $InstallRoot -State $stateDir -Logs $logsDir

    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }

    $powerShellExe = Join-Path $PSHOME 'powershell.exe'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}"' -f $runnerPath
    $action = New-ScheduledTaskAction -Execute $powerShellExe -Argument $arguments -WorkingDirectory $InstallRoot
    $trigger = New-ScheduledTaskTrigger -AtStartup
    # Daily fallback starts a stopped task after the finite restart budget;
    # IgnoreNew prevents a second agent when the original is still running.
    $fallbackTrigger = New-ScheduledTaskTrigger -Daily -At '03:00'
    $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount -RunLevel Limited
    $settingsTask = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($trigger, $fallbackTrigger) `
        -Principal $principal -Settings $settingsTask -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
    Write-Host "Agente instalado: tarefa '$TaskName' como LocalService."
    Write-Host "Estado e fila: $stateDir"
    Write-Host "Logs: $logsDir"
} finally {
    if ($tokenBytes) { [Array]::Clear($tokenBytes, 0, $tokenBytes.Length) }
    if ($questorTokenBytes) { [Array]::Clear($questorTokenBytes, 0, $questorTokenBytes.Length) }
    if ($questorTokenBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($questorTokenBstr) }
    if ($tokenBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenBstr) }
    $plainToken = $null
    $plainQuestorToken = $null
}
