# FHNW-Modulplanner

## NAS (Container Manager)

Auf dem NAS werden nur `docker-compose.yml`, `deploy/update.sh` und der `data`-Ordner gebraucht.

   ```
   fhnw-modulplanner/
   ├── docker-compose.yml
   ├── deploy/update.sh
   └── data/
   ```

## Setup

Das Projekt verwendet [uv](https://docs.astral.sh/uv/) für Python-Version, virtuelle Umgebung und Dependencies.

### Voraussetzungen

uv installieren (falls noch nicht vorhanden):

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

### Umgebung einrichten

```bash
uv sync
```

Dies installiert automatisch die definierte Python-Version (siehe `.python-version`), erstellt `.venv/` und installiert alle Dependencies inkl. Dev-Tools gemäss `uv.lock`.

### Pre-Commit hooks einmalig aktivieren:

```bash
uv run pre-commit install
```

## Tipps & Tricks

### Code ausführen

```bash
uv run <python file>
```

Jupyter Notebooks:

```bash
uv run --with jupyter jupyter lab
```

Standardmässig wird der JupyterLab Server hier gestartet: [http://localhost:8888/lab](http://localhost:8888/lab).

### Dependencies verwalten

```bash
uv add <paket>            # Laufzeit-Dependency hinzufügen
uv add --dev <paket>      # Dev-Dependency hinzufügen
uv remove <paket>         # Dependency entfernen
```

`pyproject.toml` und `uv.lock` danach immer mitcommiten.

### Pre-commit Hooks

Vor jedem Commit laufen `uv lock` sowie ruff (Linting und Formatierung).

Manuell auf alle Dateien anwenden:

```bash
uv run pre-commit run --all-files
```

### Linting / Formatierung manuell

```bash
uv run ruff check --fix
uv run ruff format
```

### Lokal entwickeln

.env:

```dotenv
DATA_DIR=./data
PORT=8090
```

```bash
uv run --env-file .env server.py # → http://localhost:8090
uv run tests/smoke_test.py # dieselben Tests wie auf GitHub
```
