# Builds public/hdr-test/reference-ultrahdr.jpg, the HDR lab's known-good gain-map JPEG.
# SDR: four equal white squares. Gain map: 0, 1, 2, 3 stops -> 1x, 2x, 4x, 8x in HDR.
# Needs Pillow, numpy and libultrahdr's ultrahdr_app (https://github.com/google/libultrahdr).
#   python scripts/make-hdr-reference.py path/to/ultrahdr_app
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 800
sdr = Image.new('RGB', (W, H), (46, 46, 46))
draw = ImageDraw.Draw(sdr)
font = ImageFont.truetype('DejaVuSans-Bold.ttf', 44)
gain = np.zeros((H // 2, W // 2), np.uint8)
for i, stops in enumerate([0, 1, 2, 3]):
    x, y = 60 + i * 280, 200
    draw.rectangle([x, y, x + 240, y + 240], fill=(255, 255, 255))
    draw.text((x + 120, y + 300), f'{2 ** stops}x', fill=(220, 220, 220), font=font, anchor='mm')
    gain[y // 2:(y + 240) // 2 + 1, x // 2:(x + 240) // 2 + 1] = round(stops / 3 * 255)
sdr.save('sdr.jpg', quality=95)
Image.fromarray(gain, 'L').save('gm.jpg', quality=95)

with open('meta.cfg', 'w') as f:
    f.write('--maxContentBoost 8 8 8\n--minContentBoost 1 1 1\n--gamma 1 1 1\n'
            '--offsetSdr 0 0 0\n--offsetHdr 0 0 0\n--hdrCapacityMin 1\n--hdrCapacityMax 8\n--useBaseColorSpace 1\n')

subprocess.run([sys.argv[1], '-m', '0', '-i', 'sdr.jpg', '-g', 'gm.jpg', '-f', 'meta.cfg',
                '-z', 'public/hdr-test/reference-ultrahdr.jpg'], check=True)
