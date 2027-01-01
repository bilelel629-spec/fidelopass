import {
  AztecCodeReader, BinaryBitmap, Code128Reader, DecodeHintType, GlobalHistogramBinarizer, HybridBinarizer,
  PDF417Reader, QRCodeReader, RGBLuminanceSource, type Reader,
} from '@zxing/library';

// Lit le code de la carte dans l'image de la caméra. Une carte Fidelopass porte un QR code, un code à
// barres (Code 128), un PDF417 ou un Aztec : on ne cherche rien d'autre, pour rester rapide.

type Source = HTMLVideoElement | HTMLCanvasElement;
type NativeDetector = { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>> };
type NativeDetectorClass = (new (options: { formats: string[] }) => NativeDetector) & {
  getSupportedFormats?: () => Promise<string[]>;
};
type Area = { width: number; height: number; maxWidth: number; squash?: number; angle?: number };

const CARD_FORMATS = ['qr_code', 'code_128', 'pdf417', 'aztec'];
const FIDELOPASS_CODE = /FID-[A-Z0-9]{4,16}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
/** Un téléphone n'est jamais tenu bien droit : les lignes sont essayées sous plusieurs angles. */
const BARCODE_ANGLES = [0, -8, 8, -4, 4, -12, 12];

async function createNativeDetector(): Promise<NativeDetector | null> {
  const Detector = (window as Window & { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats?.() ?? CARD_FORMATS;
    const formats = CARD_FORMATS.filter((format) => supported.includes(format));
    return formats.length ? new Detector({ formats }) : null;
  } catch {
    return null;
  }
}

/** Un code inconnu doit être lu deux fois de suite : une image floue peut donner une fausse lecture. */
export function createReadCheck() {
  let previous = '';
  return (value: string | null): string | null => {
    if (!value) return null;
    if (FIDELOPASS_CODE.test(value) || value === previous) return value;
    previous = value;
    return null;
  };
}

export function createCodeReader({ native = true } = {}) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.TRY_HARDER, true]]);
  const qr = new QRCodeReader();
  const code128 = new Code128Reader();
  const pdf417 = new PDF417Reader();
  const aztec = new AztecCodeReader();
  const check = createReadCheck();
  let detector: Promise<NativeDetector | null> | null = null;
  let turn = 0;

  /** Partie centrale de l'image, réduite, en niveaux de gris. */
  function grab(source: Source, width: number, height: number, area: Area) {
    const scale = Math.min(1, area.maxWidth / area.width);
    const squash = area.squash ?? 1;
    canvas.width = Math.max(1, Math.round(area.width * scale));
    canvas.height = Math.max(1, Math.round((area.height * scale) / squash));
    context!.translate(canvas.width / 2, canvas.height / 2);
    context!.scale(scale, scale / squash);
    if (area.angle) context!.rotate((area.angle * Math.PI) / 180);
    context!.drawImage(source, -width / 2, -height / 2, width, height);
    const { data } = context!.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0, j = 0; i < gray.length; i += 1, j += 4) {
      gray[i] = (data[j]! * 77 + data[j + 1]! * 150 + data[j + 2]! * 29) >> 8;
    }
    return new RGBLuminanceSource(gray, canvas.width, canvas.height);
  }

  function decode(reader: Reader, image: RGBLuminanceSource, { local = true, harder = false } = {}): string | null {
    try {
      const binarizer = local ? new HybridBinarizer(image) : new GlobalHistogramBinarizer(image);
      return reader.decode(new BinaryBitmap(binarizer), harder ? hints : undefined).getText().trim() || null;
    } catch {
      return null;
    } finally {
      reader.reset();
    }
  }

  function readImage(source: Source, width: number, height: number, zoom: number, step: number): string | null {
    const shownWidth = width / zoom;
    const shownHeight = Math.min(height / zoom, shownWidth * 1.25);
    const side = Math.min(shownWidth, shownHeight);

    const square = grab(source, width, height, { width: side, height: side, maxWidth: 480 });
    // Une fois sur deux, lecture qui supporte les reflets et les ombres.
    const qrText = decode(qr, square, { local: step % 2 === 0 });
    if (qrText) return qrText;

    // Écraser les lignes en hauteur efface le grain de l'image sans gêner la lecture.
    const lines = grab(source, width, height, {
      width: shownWidth, height: Math.min(shownHeight, shownWidth * 0.5), maxWidth: 600, squash: 3,
      angle: BARCODE_ANGLES[step % BARCODE_ANGLES.length],
    });
    const barcode = decode(code128, lines);
    if (barcode) return barcode;

    if (step % 2) return decode(aztec, square, { harder: true });
    const round = step / 2;
    return decode(pdf417, grab(source, width, height, {
      width: shownWidth, height: Math.min(shownHeight, shownWidth * 0.6), maxWidth: 420,
      angle: BARCODE_ANGLES[round % BARCODE_ANGLES.length],
    }), { local: round % 3 === 2, harder: true });
  }

  /** `zoom` : agrandissement fait à l'écran seulement, quand la caméra ne sait pas zoomer. */
  async function read(source: Source, width: number, height: number, zoom = 1): Promise<string | null> {
    if (!context || !width || !height) return null;
    turn += 1;
    if (native) {
      detector ??= createNativeDetector();
      const ready = await detector;
      if (ready) {
        const found = await ready.detect(source).catch(() => []);
        const value = check(found.find((result) => result.rawValue?.trim())?.rawValue?.trim() ?? null);
        // Certains téléphones annoncent un lecteur qui ne trouve rien : l'autre reste en secours.
        if (value || turn % 3) return value;
        return check(readImage(source, width, height, zoom, Math.floor(turn / 3)));
      }
    }
    return check(readImage(source, width, height, zoom, turn));
  }

  return { read };
}
