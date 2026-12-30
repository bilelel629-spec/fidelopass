const token = location.hash.slice(1);
const result = document.querySelector('#result');
const photo = document.querySelector('#photo');
const send = document.querySelector('#send');

async function submit(code) {
  result.textContent = 'Envoi vers ton ordinateur…';
  let response;
  try {
    response = await fetch('/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    result.textContent = 'Le Mac ne répond pas. Vérifie la connexion Wi-Fi et la page de test.';
    return;
  }
  if (response.status === 401) {
    result.textContent = 'Rouvre le lien avec le QR affiché sur l’ordinateur.';
  } else if (response.ok) {
    result.textContent = (await response.json()).message;
  } else {
    result.textContent = 'Le code n’a pas pu être envoyé.';
  }
}

async function run(action) {
  photo.disabled = send.disabled = true;
  try { await action(); }
  finally { photo.disabled = send.disabled = false; }
}

photo.addEventListener('change', () => {
  const file = photo.files[0];
  photo.value = '';
  if (!file) return;
  void run(async () => {
    result.textContent = 'Lecture de la photo…';
    const url = URL.createObjectURL(file);
    let code;
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const source = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
      const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source));
      const reader = new ZXing.MultiFormatReader();
      code = reader.decode(bitmap, new Map([[ZXing.DecodeHintType.TRY_HARDER, true]])).getText();
    } catch {
      result.textContent = 'Code illisible. Reprends la photo de face, en cadrant un seul code.';
      return;
    } finally { URL.revokeObjectURL(url); }
    await submit(code);
  });
});

send.addEventListener('click', () => void run(() => submit('FID-DEADBEEF')));

if (!/^[0-9A-F]{36}$/.test(token)) {
  photo.disabled = send.disabled = true;
  result.textContent = 'Scanne le QR de connexion affiché sur ton ordinateur.';
}
