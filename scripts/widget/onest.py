"""Regenerate the checked-in API 24-compatible faces (Python 3, fonttools==4.60.1)."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
RES = ROOT / 'android/app/src/main/res'
SOURCE = 'https://raw.githubusercontent.com/google/fonts/4c1db3aec83c67dd223dd82a68c039cab30917a9/ofl/onest/'
DIGEST = '966c5c29b4755da84b6854d5c21dd4eaa2420225d0e9874de602de176d4a9f31'


def face(data, weight):
    # Static TrueType, not a variable face (Android 8+) or WebView WOFF2.
    font = TTFont(BytesIO(data), recalcTimestamp=False)
    instantiateVariableFont(font, {'wght': weight}, inplace=True, updateFontNames=True)
    options = subset.Options()
    # Onest's pnum lookup maps from .tf glyphs. Retain both lookup tables
    # during subsetting, but only enable pnum when drawing.
    options.layout_features += ['pnum', 'tnum']
    options.name_IDs += [13, 14]  # OFL and license URL
    keep = subset.Subsetter(options)
    keep.populate(unicodes=[*range(0x20, 0x180), *range(0x400, 0x500), *range(0x2000, 0x2070), 0x301, 0x2116])
    keep.subset(font)
    if 'fvar' in font or 'pnum' not in {entry.FeatureTag for entry in font['GSUB'].table.FeatureList.FeatureRecord}:
        raise ValueError('Expected static Onest with proportional figures')
    if any(ord(char) not in font.getBestCmap() for char in 'ФПМИЁёАЯІўAz0123456789–…'):
        raise ValueError('Missing widget glyphs')
    output = BytesIO()
    font.save(output)
    return output.getvalue()


def main():
    with urlopen(SOURCE + 'Onest%5Bwght%5D.ttf', timeout=30) as response:
        data = response.read()
    if sha256(data).hexdigest() != DIGEST:
        raise ValueError('Unrecognized upstream Onest')
    license_text = (ROOT / 'web/public/fonts/OFL.txt').read_bytes()
    with urlopen(SOURCE + 'OFL.txt', timeout=30) as response:
        if response.read().split() != license_text.split():
            raise ValueError('Onest license changed')
    (RES / 'raw').mkdir(exist_ok=True)
    (RES / 'raw/onest_ofl.txt').write_bytes(license_text)
    (RES / 'font').mkdir(exist_ok=True)
    for weight in (500, 600):
        result = face(data, weight)
        path = RES / f'font/onest_{weight}.ttf'
        path.write_bytes(result)
        print(path.name, len(result), sha256(result).hexdigest())


if __name__ == '__main__':
    main()
