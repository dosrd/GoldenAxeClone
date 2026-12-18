/** Cuts the app's icon and splash out of the opening film's painting of Adino. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FROM = path.join(HERE, '..', '..', 'assets', 'concepts', 'opening', 'call-boran.png');
const TO = path.join(HERE, '..', 'native', 'app', 'src', 'main', 'res', 'drawable-nodpi');
// Android shows the middle two thirds of an icon's picture, so the axe and the helmet have to be in those.
const SIDE = 1400, LEFT = 150, ABOVE = 236;
const sky = await sharp(FROM).extend({ top: ABOVE, bottom: 12, extendWith: 'mirror' }).toBuffer();
const square = await sharp(sky).extract({ left: LEFT, top: 0, width: SIDE, height: SIDE }).modulate({ brightness: 1.12, saturation: 1.1 }).toBuffer();
await sharp(square).resize(432, 432).webp({ quality: 92 }).toFile(path.join(TO, 'icon.webp'));
// The splash's picture is cut to a circle of two thirds as well.
await sharp(square).resize(1152, 1152).webp({ quality: 90 }).toFile(path.join(TO, 'splash_icon.webp'));
// What the Play Store wants beside it.
const inner = Math.round(SIDE / 6);
await sharp(square).extract({ left: inner, top: inner, width: SIDE - 2 * inner, height: SIDE - 2 * inner }).resize(512, 512).png().toFile(path.join(HERE, '..', 'store-icon.png'));
