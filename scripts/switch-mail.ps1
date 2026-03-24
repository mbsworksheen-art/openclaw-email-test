<#
.SYNOPSIS
  多邮箱配置 CLI: 切换/测试/查询/重载 Webhook Router 邮件配置。

.DESCRIPTION
  该脚本帮助你在命令行执行以下操作：
  - 切换当前激活的 Profile (POST /api/admin/mail/switch)
  - 测试某个 Profile SMTP/IMAP 可用性 (POST /api/admin/mail/test)
  - 查询当前 Profile 列表 (GET /api/admin/mail/profiles)
  - 重新加载配置 (POST /api/admin/mail/reload)

.EXAMPLE
  .\switch-mail.ps1 -Profile qq -Action switch
  .\switch-mail.ps1 -Profile 163 -Action test
  .\switch-mail.ps1 -Action list
  .\switch-mail.ps1 -Action reload

.PARAMETER Profile
  目标配置文件 ID，例如 qq/gmail/163。

.PARAMETER Action
  可选值：switch,test,list,reload (默认 switch)。

.PARAMETER Endpoint
  Webhook Router API 基础 URL，默认 http://localhost:8080。
#>

param(
    [Parameter(Mandatory=$false)]
    [string]$Profile,

    [Parameter(Mandatory=$false)]
    [ValidateSet('switch','test','list','reload')]
    [string]$Action = 'switch',

    [Parameter(Mandatory=$false)]
    [string]$Endpoint = 'http://localhost:8080'
)

function Fail([string]$msg) {
    Write-Host "ERROR: $msg" -ForegroundColor Red
    exit 1
}

function Invoke-JsonEndpoint {
    param([string]$Method, [string]$Route, $Body=$null)

    $uri = "$Endpoint$Route"
    try {
        if ($Body -ne $null) {
            $payload = $Body | ConvertTo-Json -Depth 10
            $res = Invoke-RestMethod -Method $Method -Uri $uri -ContentType 'application/json' -Body $payload -ErrorAction Stop
        } else {
            $res = Invoke-RestMethod -Method $Method -Uri $uri -ErrorAction Stop
        }
        return $res
    } catch {
        Write-Host "调用失败: $uri" -ForegroundColor Red
        $_ | Format-List -Force
        exit 2
    }
}

switch ($Action) {
    'list' {
        Write-Host "[switch-mail] 查询配置文件列表..." -ForegroundColor Cyan
        $result = Invoke-JsonEndpoint -Method 'GET' -Route '/api/admin/mail/profiles'
        $result | ConvertTo-Json -Depth 10
        break
    }

    'switch' {
        if (-not $Profile) { Fail '请通过 -Profile 指定目标配置ID，例如 qq/gmail/163。' }
        Write-Host "[switch-mail] 正在切换到 profile: $Profile ..." -ForegroundColor Cyan
        $result = Invoke-JsonEndpoint -Method 'POST' -Route '/api/admin/mail/switch' -Body @{ profileId = $Profile }
        $result | ConvertTo-Json -Depth 10
        break
    }

    'test' {
        if (-not $Profile) { Fail '请通过 -Profile 指定目标配置ID，例如 qq/gmail/163。' }
        Write-Host "[switch-mail] 正在测试 profile: $Profile ..." -ForegroundColor Cyan
        $result = Invoke-JsonEndpoint -Method 'POST' -Route '/api/admin/mail/test' -Body @{ profileId = $Profile }
        $result | ConvertTo-Json -Depth 10
        break
    }

    'reload' {
        Write-Host "[switch-mail] 正在重新加载配置..." -ForegroundColor Cyan
        $result = Invoke-JsonEndpoint -Method 'POST' -Route '/api/admin/mail/reload'
        $result | ConvertTo-Json -Depth 10
        break
    }

    default {
        Fail "未知 Action: $Action"
    }
}

Write-Host "[switch-mail] 完成" -ForegroundColor Green