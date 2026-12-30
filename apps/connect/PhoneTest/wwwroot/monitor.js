const received = document.querySelector('#received');
const sound = document.querySelector('#sound');
let last = 0;
let audio;

sound.addEventListener('click', async () => {
  audio ??= new AudioContext();
  await audio.resume();
  sound.textContent = 'Son activé';
});

function play() {
  if (!audio || audio.state !== 'running') return;
  const beep = audio.createOscillator();
  const level = audio.createGain();
  beep.frequency.value = 660;
  level.gain.value = 0.06;
  beep.connect(level).connect(audio.destination);
  beep.start();
  beep.stop(audio.currentTime + 0.13);
}

async function check() {
  try {
    const response = await fetch('/status', { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Status unavailable');
    const { last: entry } = await response.json();
    if (entry?.number && entry.number !== last) {
      last = entry.number;
      if (entry.status === 'Card' || entry.status === 'Command') play();
    }
    received.textContent = entry ? `Scan ${entry.number} reçu · ${entry.message}` : 'En attente d’un scan…';
  } catch {
    received.textContent = 'Connexion au test local indisponible.';
  }
  setTimeout(check, 700);
}
void check();
