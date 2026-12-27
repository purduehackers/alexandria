"""Install a per-user macOS LaunchAgent. Run on the encoder host."""
import os
import plistlib
from pathlib import Path
import subprocess

LABEL = 'org.purduehackers.alexandria'
BASE = Path(__file__).resolve().parents[1]
HOME = Path.home()


def install():
    os.umask(0o077)
    agents = HOME / 'Library/LaunchAgents'
    agents.mkdir(parents=True, exist_ok=True)
    path = agents / (LABEL + '.plist')
    logs = HOME / 'Library/Logs' / LABEL
    logs.mkdir(parents=True, exist_ok=True)
    for file in (BASE/'alexandria', BASE/'.venv/bin/python', HOME/'.config/alexandria/worker.env'):
        if not file.is_file():
            raise SystemExit(f'Missing {file}')
    domain = f'gui/{os.getuid()}'
    if subprocess.run(['launchctl', 'print', f'{domain}/{LABEL}'],
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
        raise SystemExit('Worker already loaded')
    job = dict(Label=LABEL, WorkingDirectory=str(BASE), ProcessType='Background',
               ProgramArguments=[str(BASE/'alexandria'), 'sync'],
               StartCalendarInterval=dict(Minute=15), RunAtLoad=True,
               StandardOutPath=str(logs/'sync.log'), StandardErrorPath=str(logs/'events.log'))
    with path.open('xb') as dest:
        plistlib.dump(job, dest)
    subprocess.run(['plutil', '-lint', str(path)], check=True)
    subprocess.run(['launchctl', 'bootstrap', domain, str(path)], check=True)


if __name__ == '__main__':
    install()
