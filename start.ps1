# Lance Open Finance avec son assistant local (Windows) : double-clic sur start.cmd, ou
#   powershell -ExecutionPolicy Bypass -File start.ps1 [-Demo] [-OllamaNatif] [-Modele NOM]
#   -Demo         charge des données fictives pour découvrir l'application (sans effet si elles sont déjà là)
#   -OllamaNatif  utilise l'application Ollama installée sur l'ordinateur (utilise la carte graphique si possible)
#   -Modele NOM   modèle de l'assistant (par défaut qwen3:4b, 2,6 Go ; qwen3:8b si 16 Go de mémoire ou plus)
param(
	[switch]$Demo,
	[switch]$OllamaNatif,
	[string]$Modele = $(if ($env:OLLAMA_MODEL) { $env:OLLAMA_MODEL } else { 'qwen3:4b' })
)
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

function Stop-WithMessage([string]$Message) {
	Write-Host $Message -ForegroundColor Red
	Read-Host 'Appuyez sur Entrée pour fermer'
	exit 1
}

function Invoke-Checked([string]$Description, [scriptblock]$Command) {
	Write-Host "→ $Description" -ForegroundColor Cyan
	& $Command
	if ($LASTEXITCODE -ne 0) { Stop-WithMessage "Échec : $Description" }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
	Stop-WithMessage "Docker n'est pas installé : installez Docker Desktop (https://www.docker.com/products/docker-desktop/) puis relancez."
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
	Stop-WithMessage "Docker ne répond pas : ouvrez Docker Desktop, attendez qu'il soit démarré, puis relancez."
}

$env:OLLAMA_MODEL = $Modele
if ($OllamaNatif) {
	if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
		Stop-WithMessage "Ollama n'est pas installé : téléchargez-le sur https://ollama.com/download puis relancez."
	}
	$env:OPEN_FINANCE_OLLAMA_HOST = 'http://host.docker.internal:11434'
	Invoke-Checked 'Téléchargement des images Docker…' { docker compose pull open-finance }
	Invoke-Checked "Démarrage d'Open Finance…" { docker compose up -d --no-build --no-deps open-finance }
	Invoke-Checked "Modèle de l'assistant $Modele (téléchargé une seule fois)…" { ollama pull $Modele }
} else {
	Invoke-Checked 'Téléchargement des images Docker…' { docker compose pull open-finance ollama }
	Invoke-Checked "Démarrage d'Open Finance et de l'assistant…" { docker compose up -d --no-build open-finance ollama }
	do {
		Start-Sleep -Seconds 2
		docker compose exec -T ollama ollama list *> $null
	} while ($LASTEXITCODE -ne 0)
	Invoke-Checked "Modèle de l'assistant $Modele (téléchargé une seule fois)…" { docker compose exec -T ollama ollama pull $Modele }
}

Write-Host "→ Attente de l'application…" -ForegroundColor Cyan
$ready = $false
for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
	try {
		$ready = (Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200
	} catch {
		Start-Sleep -Seconds 2
	}
}
if (-not $ready) { Stop-WithMessage "L'application ne répond pas. Journal : docker compose logs open-finance" }

if ($Demo) {
	Invoke-Checked 'Chargement des données de démonstration…' { docker compose exec -T open-finance node cli.cjs seed-demo }
}

Write-Host '✓ Open Finance est prêt : http://127.0.0.1:3000' -ForegroundColor Green
Start-Process 'http://127.0.0.1:3000'
