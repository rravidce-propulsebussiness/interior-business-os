import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function renderConstructionGuidePdf(input: {
  companyName: string;
  packages: ReadonlyArray<{ name: string; rate_per_sqft: number }>;
}) {
  const document = await PDFDocument.create();
  document.setTitle('Construction package brochure');
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const page = document.addPage([595, 842]);
  const burgundy = rgb(0.53, 0.21, 0.17);
  const ink = rgb(0.16, 0.13, 0.12);
  const muted = rgb(0.36, 0.3, 0.27);
  const cream = rgb(0.98, 0.95, 0.92);
  const white = rgb(1, 1, 1);
  const clean = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]/g, '')
      .trim();

  page.drawRectangle({
    x: 0,
    y: 649,
    width: 595,
    height: 193,
    color: burgundy,
  });
  page.drawText(clean(input.companyName).slice(0, 85) || 'Construction team', {
    x: 45,
    y: 779,
    size: 13,
    font: bold,
    color: white,
    maxWidth: 505,
  });
  page.drawText('Construction packages', {
    x: 45,
    y: 711,
    size: 32,
    font: bold,
    color: white,
  });
  page.drawText('Indicative rates per square foot of built-up area', {
    x: 45,
    y: 677,
    size: 12,
    font: regular,
    color: white,
  });

  let y = 602;
  for (const item of input.packages.slice(0, 8)) {
    page.drawRectangle({
      x: 45,
      y: y - 11,
      width: 505,
      height: 35,
      color: cream,
    });
    page.drawText(clean(item.name).slice(0, 48) || 'Construction package', {
      x: 57,
      y,
      size: 10,
      font: bold,
      color: ink,
      maxWidth: 308,
    });
    page.drawText(`INR ${item.rate_per_sqft.toLocaleString('en-IN')} / sq ft`, {
      x: 381,
      y,
      size: 10,
      font: bold,
      color: burgundy,
    });
    y -= 42;
  }
  if (!input.packages.length) {
    page.drawText(
      'Request a site-specific construction estimate from our team.',
      {
        x: 45,
        y,
        size: 11,
        font: regular,
        color: ink,
      },
    );
    y -= 42;
  }

  page.drawText('What happens next', {
    x: 45,
    y: y - 23,
    size: 19,
    font: bold,
    color: ink,
  });
  page.drawText(
    'We review your layout, built-up area and site conditions with you.\n' +
      'We then confirm the package specifications, inclusions and project scope.',
    { x: 45, y: y - 52, size: 11, font: regular, color: muted, lineHeight: 17 },
  );
  page.drawText(
    'Indicative pricing. Final costs depend on the agreed scope, specifications and taxes.',
    { x: 45, y: 61, size: 9, font: regular, color: muted, maxWidth: 505 },
  );
  return Buffer.from(await document.save());
}
