"""Company branding shared by every generated document (PDF and Excel):
invoices, contracts and reports. The logo comes from the web app's SVG
(frontend/src/assets/icons/SalvidaLogo.jsx), cropped to its content."""

from pathlib import Path

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"

# Vector logo for PDFs (fpdf2 renders SVG natively).
LOGO_SVG = ASSETS_DIR / "salvida-logo.svg"
# Raster copy (800 px wide, transparent) for Excel, which can't embed SVG.
# Regenerate with: rsvg-convert -w 800 salvida-logo.svg -o salvida-logo.png
LOGO_PNG = ASSETS_DIR / "salvida-logo.png"
# height / width of the logo.
LOGO_RATIO = 624 / 966

# Logo colours: dark purple (SAL + house) and light purple (VIDA).
BRAND_RGB = (79, 40, 112)
BRAND_LIGHT_RGB = (140, 92, 157)
BRAND_HEX = "4F2870"


def logo_height(width: float) -> float:
    return width * LOGO_RATIO


def pdf_logo(pdf, x: float, y: float, w: float) -> float:
    """Draws the logo on an fpdf2 page and returns its height (same units)."""
    pdf.image(str(LOGO_SVG), x=x, y=y, w=w)
    return logo_height(w)
