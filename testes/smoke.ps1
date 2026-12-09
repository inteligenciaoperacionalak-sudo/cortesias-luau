# Teste rápido da API publicada (não usa PIN real). Uso: powershell -File testes\smoke.ps1
$API = "https://wughmiprdbycsmkjsslj.supabase.co/functions/v1/luau/api"
$falhas = 0
function Checar($nome, $ok, $det = "") { if ($ok) { Write-Output "OK    $nome" } else { Write-Output "FALHA $nome $det"; $script:falhas++ } }
function Chamar($metodo, $rota, $corpo = $null, $cab = @{}) {
  try {
    $p = @{ Uri = "$API$rota"; Method = $metodo; Headers = $cab; ContentType = "application/json; charset=utf-8"; UseBasicParsing = $true }
    if ($corpo) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($corpo | ConvertTo-Json -Compress)) }
    $r = Invoke-WebRequest @p
    return @{ status = [int]$r.StatusCode; json = ([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json) }
  } catch {
    $resp = $_.Exception.Response
    if (-not $resp) { return @{ status = 0; json = $null } }
    $sr = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
    $txt = $sr.ReadToEnd()
    return @{ status = [int]$resp.StatusCode; json = ($txt | ConvertFrom-Json -ErrorAction SilentlyContinue) }
  }
}

# 1. Entrada: o Luau aparece com 4 usuários e a edição é uma sexta
$r = Chamar GET "/eventos"
$luau = $r.json.eventos | Where-Object { $_.slug -eq "luau" }
Checar "eventos: luau listado" ($r.status -eq 200 -and $luau)
Checar "eventos: luau com 4 usuarios" ($luau.usuarios.Count -eq 4)
Checar "eventos: edicao do luau numa sexta" ($luau -and ([datetime]::ParseExact($luau.edicao, "yyyy-MM-dd", $null)).DayOfWeek -eq "Friday") $luau.edicao
# Encerramento: sábado 03:30 da Bahia = 06:30 UTC
Checar "eventos: luau encerra sabado 06:30 UTC" ($luau -and $luau.fecha_em -like "*T06:30:00.000Z") $luau.fecha_em

# 2. Autenticação
$r = Chamar GET "/distribuir" $null @{ "x-evento" = "luau"; "x-usuario" = "palco"; "x-pin" = "0000000" }
Checar "PIN errado -> 401" ($r.status -eq 401) $r.status
$r = Chamar GET "/painel" $null @{ "x-evento" = "luau"; "x-usuario" = "casa"; "x-pin" = "0000000" }
Checar "PIN errado da diretoria -> 401" ($r.status -eq 401) $r.status
$r = Chamar GET "/casa/eventos" $null @{ "x-evento" = "luau" }
Checar "casa/eventos sem PIN -> 401" ($r.status -eq 401) $r.status
$r = Chamar POST "/portaria/qr" @{ codigo = "LUAU-TOA:AAAAAAAAAAAAAAAA" } @{ "x-evento" = "luau" }
Checar "portaria/qr sem PIN -> 401" ($r.status -eq 401) $r.status
$r = Chamar GET "/distribuir" $null @{ "x-evento" = "nao-existe"; "x-usuario" = "palco"; "x-pin" = "1234" }
Checar "evento inexistente -> 404" ($r.status -eq 404) $r.status

# 3. Rotas públicas do convidado
$r = Chamar GET "/link/XXXXXXXX"
Checar "link invalido -> 404 'nao e valido'" ($r.status -eq 404 -and $r.json.erro -like "*lido*") $r.json.erro
$r = Chamar POST "/ingresso" @{ documento = "52998224725"; nascimento = "1990-01-01" }
Checar "ingresso nao achado -> 404 generico" ($r.status -eq 404 -and $r.json.erro -like "*achamos*") $r.json.erro
$r = Chamar POST "/ingresso" @{ documento = ""; nascimento = "" }
Checar "ingresso sem dados -> 400" ($r.status -eq 400) $r.status
$r = Chamar POST "/pin" @{ usuario = "palco"; pin = "1234"; admin_pin = "errado" } @{ "x-evento" = "luau" }
Checar "trocar PIN sem PIN de compras -> 401" ($r.status -eq 401) $r.status

Write-Output "---"
if ($falhas) { Write-Output "$falhas falha(s)"; exit 1 } else { Write-Output "Tudo OK"; exit 0 }
