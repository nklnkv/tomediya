import sharp from 'sharp';

// Figma 4506:2383 uses a 592 × 122 band across a square, centred by default.
// Match only the original fill so a custom crop supplied by a designer wins.
const originalFill = 'href="#image0_4506_2383" transform="matrix(0.000488281 0 0 0.00236936 0 -1.92623)"';
const bandHeight = 122 / 592;

export async function frameSoloTicketPhoto(html, photo) {
  if (!html.includes(originalFill)) return html;

  // The solo source places the performer on the centre line. Analyse just that
  // column so a lamp or a second person in the club cannot pull the crop sideways.
  const size = 256;
  const thumbnail = await sharp(photo).resize(size, size, {fit:'fill'}).png().toBuffer();
  const region = {left:97, top:56, width:62, height:128};
  const subject = await sharp(thumbnail).extract(region).png().toBuffer();
  const {info} = await sharp(subject)
    .resize(region.width, Math.round(size * bandHeight), {position:sharp.strategy.attention})
    .raw().toBuffer({resolveWithObject:true});

  const center = (region.top + info.attentionY) / size;
  // Only lift the window if the point of interest actually falls above the
  // designed band. Bright clothing below a well-framed face must not move it.
  if (!Number.isFinite(center) || center >= (1 - bandHeight) / 2) return html;
  const offset = (0.5 - center / bandHeight).toFixed(6);
  return html.replace(originalFill, originalFill.replace('-1.92623', offset));
}
