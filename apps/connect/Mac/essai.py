#!/usr/bin/env python3
"""Fausse scannette serie pour essayer Connect sans materiel.

  python3 essai.py "/chemin/Fidelopass Connect.app"

Ouvre l'application avec un port serie virtuel. Choisissez ce port dans Connect, puis
tapez ici le code d'une carte et Entree : il arrive comme un vrai scan.
"""
import os
import pty
import subprocess
import sys
import tty

master, slave = pty.openpty()
tty.setraw(slave)
port = os.ttyname(slave)
app = subprocess.Popen([os.path.join(sys.argv[1], "Contents/MacOS/FidelopassConnect")],
                       env={**os.environ, "FIDELOPASS_CONNECT_TEST_PORT": port})
print(f"Port virtuel : {port}\nTapez un code puis Entree (Ctrl+D pour finir).", flush=True)
try:
    for line in sys.stdin:
        os.write(master, line.strip().encode() + b"\r")
finally:
    app.terminate()
