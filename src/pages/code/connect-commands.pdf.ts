import type { APIRoute } from 'astro';
import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import commands from '../../../apps/connect/commands.json';

export const GET: APIRoute = () => {
  const page = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  page.setProperties({ title: 'Commandes Fidelopass Connect' });
  page.setTextColor('#0369a1');
  page.setFont('helvetica', 'bold');
  page.setFontSize(11);
  page.text('FIDELOPASS CONNECT', 18, 19);
  page.setTextColor('#0f172a');
  page.setFontSize(24);
  page.text('Commandes de caisse', 18, 32);
  page.setFont('helvetica', 'normal');
  page.setFontSize(10);
  page.text('Imprimez à 100 % et scannez un seul code par commande.', 18, 41);

  for (const [index, command] of commands.entries()) {
    const top = 50 + index * 45;
    page.setDrawColor('#cbd5e1');
    page.roundedRect(18, top, 174, 40, 2, 2);
    page.setFont('helvetica', 'bold');
    page.setFontSize(12);
    page.text(command.label, 23, top + 8);

    // Vector modules keep sharp edges and leave quiet zones on both sides.
    page.setFillColor('#000000');
    const barcode: { encodings?: Array<{ data: string }> } = {};
    JsBarcode(barcode, command.payload, { format: 'CODE128' });
    const moduleWidth = 0.44;
    for (const [module, bar] of Array.from(barcode.encodings![0].data).entries()) {
      if (bar === '1') page.rect(28 + module * moduleWidth, top + 12, moduleWidth, 16, 'F');
    }

    const { modules } = QRCode.create(command.payload, { errorCorrectionLevel: 'M' });
    const cell = 0.95;
    for (let row = 0; row < modules.size; row++) {
      for (let column = 0; column < modules.size; column++) {
        if (modules.get(row, column)) page.rect(158 + column * cell, top + 6 + row * cell, cell, cell, 'F');
      }
    }

    page.setFont('helvetica', 'normal');
    page.setFontSize(9);
    page.text('Code 128', 28, top + 34);
    page.text('QR Code', 168, top + 34, { align: 'center' });
  }

  return new Response(page.output('arraybuffer'), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="commandes-fidelopass-connect.pdf"',
    },
  });
};
