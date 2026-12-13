"""Invoice PDF (factura / factura rectificativa) — issues #70 / #98.

Rendered from the invoice snapshot stored in public.invoices, so a PDF can be
re-generated at any time and always shows exactly what was issued.

fpdf2 core fonts (Helvetica) are latin-1: every text goes through _t() so
characters outside latin-1 ("€", "—", …) never break the PDF.
"""
from __future__ import annotations

import io
import logging
from dataclasses import dataclass
from datetime import date
from typing import Optional

from fpdf import FPDF

from services.branding import BRAND_RGB, pdf_logo

logger = logging.getLogger(__name__)

_BRAND = BRAND_RGB           # logo purple (services/branding.py)
_TEXT = (31, 41, 55)         # slate-800
_MUTED = (100, 116, 139)     # slate-500
_LINE = (226, 232, 240)      # slate-200
_SOFT = (246, 242, 250)      # light purple background


@dataclass
class InvoiceDoc:
    invoice_number: str
    kind: str                           # service | voucher | rectificative
    issue_date: str                     # ISO date
    issuer_name: str
    issuer_tax_id: str
    issuer_address: str
    issuer_phone: str
    issuer_email: str
    recipient_name: str
    recipient_tax_id: str
    recipient_address: str
    recipient_email: str
    concept: str
    detail: Optional[str]
    base_cents: int
    vat_rate: float
    vat_cents: int
    total_cents: int
    currency: str = "EUR"
    rectification_type: Optional[str] = None      # substitution | cancellation
    rectified_number: Optional[str] = None        # number of the invoice it rectifies
    rectified_issue_date: Optional[str] = None
    rectification_reason: Optional[str] = None
    signature_png: Optional[bytes] = None         # service invoices: drawn signature
    signed_at: Optional[str] = None


# ---------------------------------------------------------------------------
# Formatting helpers
# ---------------------------------------------------------------------------
def _t(text: Optional[str]) -> str:
    """Make a string safe for the latin-1 core fonts."""
    if not text:
        return ""
    text = (
        text.replace("€", "EUR").replace("—", "-").replace("–", "-")
        .replace("“", '"').replace("”", '"').replace("’", "'").replace("…", "...")
    )
    return text.encode("latin-1", "replace").decode("latin-1")


def format_money(cents: int, currency: str = "EUR") -> str:
    """1234567 → '12.345,67 EUR' (Spanish format)."""
    sign = "-" if cents < 0 else ""
    cents = abs(cents)
    euros, rest = divmod(cents, 100)
    return f"{sign}{euros:,}".replace(",", ".") + f",{rest:02d} {currency}"


def vat_breakdown(total_cents: int, vat_rate: float) -> tuple[int, int]:
    """Splits a VAT-included total into (base, vat); base + vat == total.
    Mirrors _insert_invoice in migration 022 (round half away from zero)."""
    exact = total_cents / (1 + vat_rate / 100)
    base = int(exact + 0.5) if exact >= 0 else -int(-exact + 0.5)
    return base, total_cents - base


def format_short_date(iso: Optional[str]) -> str:
    if not iso:
        return ""
    try:
        return date.fromisoformat(iso[:10]).strftime("%d/%m/%Y")
    except ValueError:
        return iso


def _rate(vat_rate: float) -> str:
    return f"{vat_rate:g}".replace(".", ",")


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------
class _InvoicePDF(FPDF):
    def __init__(self, footer_text: str):
        super().__init__(format="A4")
        self._footer_text = footer_text

    def footer(self) -> None:
        self.set_y(-18)
        self.set_draw_color(*_LINE)
        self.line(20, self.get_y(), 190, self.get_y())
        self.ln(2)
        self.set_font("Helvetica", size=8)
        self.set_text_color(*_MUTED)
        self.multi_cell(0, 4, _t(self._footer_text), align="C")


def _section_title(pdf: FPDF, title: str) -> None:
    pdf.ln(4)
    pdf.set_font("Helvetica", style="B", size=11)
    pdf.set_text_color(*_BRAND)
    pdf.cell(0, 7, _t(title.upper()), new_x="LMARGIN", new_y="NEXT")
    pdf.set_draw_color(*_BRAND)
    pdf.set_line_width(0.4)
    pdf.line(20, pdf.get_y(), 190, pdf.get_y())
    pdf.set_line_width(0.2)
    pdf.ln(2)


def _party(pdf: FPDF, x: float, y: float, title: str, lines: list[str]) -> float:
    """Draws an issuer/recipient block at (x, y); returns the bottom y."""
    pdf.set_xy(x, y)
    pdf.set_font("Helvetica", style="B", size=9)
    pdf.set_text_color(*_BRAND)
    pdf.cell(80, 5, _t(title.upper()), new_x="LEFT", new_y="NEXT")
    pdf.set_font("Helvetica", style="B", size=10)
    pdf.set_text_color(*_TEXT)
    pdf.set_x(x)
    pdf.multi_cell(80, 5, _t(lines[0]), align="L", new_x="LEFT", new_y="NEXT")
    pdf.set_font("Helvetica", size=9)
    pdf.set_text_color(*_MUTED)
    for line in lines[1:]:
        if line:
            pdf.set_x(x)
            pdf.multi_cell(80, 4.5, _t(line), align="L", new_x="LEFT", new_y="NEXT")
    return pdf.get_y()


def _amount_row(pdf: FPDF, label: str, value: str, *, bold: bool = False, fill: bool = False) -> None:
    pdf.set_font("Helvetica", style="B" if bold else "", size=11 if bold else 10)
    pdf.set_text_color(*_TEXT)
    if fill:
        pdf.set_fill_color(*_SOFT)
    pdf.cell(120, 8, _t(label), fill=fill, new_x="RIGHT", new_y="TOP")
    pdf.cell(50, 8, _t(value), align="R", fill=fill, new_x="LMARGIN", new_y="NEXT")


def generate_invoice_pdf(doc: InvoiceDoc) -> bytes:
    is_rect = doc.kind == "rectificative"
    pdf = _InvoicePDF(footer_text=f"{doc.issuer_name} - NIF {doc.issuer_tax_id} - {doc.issuer_email}")
    pdf.set_margins(left=20, top=18, right=20)
    pdf.set_auto_page_break(auto=True, margin=24)
    pdf.add_page()

    # ── Brand + title ─────────────────────────────────────────────────────
    top = pdf.get_y()
    logo_h = pdf_logo(pdf, x=pdf.l_margin, y=top, w=40)
    pdf.set_y(top + logo_h + 1)
    pdf.set_font("Helvetica", size=9)
    pdf.set_text_color(*_MUTED)
    pdf.cell(85, 5, _t("Movilidad con dignidad"), new_x="LMARGIN", new_y="NEXT")
    brand_bottom = pdf.get_y()

    pdf.set_xy(105, top)
    pdf.set_fill_color(*_SOFT)
    pdf.set_font("Helvetica", style="B", size=14 if is_rect else 16)
    pdf.set_text_color(*_BRAND)
    pdf.cell(85, 10, _t("FACTURA RECTIFICATIVA" if is_rect else "FACTURA"), align="R", fill=True,
             new_x="LEFT", new_y="NEXT")
    pdf.set_font("Helvetica", size=9)
    pdf.set_text_color(*_TEXT)
    pdf.set_x(105)
    pdf.cell(85, 5, _t(f"Nº {doc.invoice_number}"), align="R", fill=True, new_x="LEFT", new_y="NEXT")
    pdf.set_x(105)
    pdf.cell(85, 5, _t(f"Fecha: {format_short_date(doc.issue_date)}"), align="R", fill=True,
             new_x="LMARGIN", new_y="NEXT")

    # ── Issuer / recipient ────────────────────────────────────────────────
    y = max(pdf.get_y(), brand_bottom) + 6
    bottom_issuer = _party(pdf, 20, y, "Emisor", [
        doc.issuer_name, f"NIF: {doc.issuer_tax_id}", doc.issuer_address,
        f"Tel. {doc.issuer_phone}" if doc.issuer_phone else "", doc.issuer_email,
    ])
    bottom_recipient = _party(pdf, 110, y, "Cliente", [
        doc.recipient_name, f"NIF/DNI: {doc.recipient_tax_id}" if doc.recipient_tax_id else "",
        doc.recipient_address, doc.recipient_email,
    ])
    pdf.set_y(max(bottom_issuer, bottom_recipient) + 2)

    # ── Rectification box ─────────────────────────────────────────────────
    if is_rect:
        pdf.ln(2)
        pdf.set_fill_color(*_SOFT)
        pdf.set_font("Helvetica", size=9)
        pdf.set_text_color(*_TEXT)
        what = "Anula" if doc.rectification_type == "cancellation" else "Sustituye a"
        text = f"{what} la factura {doc.rectified_number or ''}"
        if doc.rectified_issue_date:
            text += f" de fecha {format_short_date(doc.rectified_issue_date)}"
        text += "."
        if doc.rectification_reason:
            text += f" Motivo: {doc.rectification_reason}"
        pdf.multi_cell(170, 5.5, _t(text), align="L", fill=True, new_x="LMARGIN", new_y="NEXT")

    # ── Lines ─────────────────────────────────────────────────────────────
    _section_title(pdf, "Concepto")
    pdf.set_font("Helvetica", style="B", size=10)
    pdf.set_text_color(*_TEXT)
    y = pdf.get_y()
    pdf.multi_cell(120, 6, _t(doc.concept), new_x="RIGHT", new_y="TOP")
    pdf.set_xy(140, y)
    pdf.set_font("Helvetica", size=10)
    pdf.cell(50, 6, _t(format_money(doc.base_cents, doc.currency)), align="R", new_x="LMARGIN", new_y="NEXT")
    if doc.detail:
        pdf.set_font("Helvetica", size=9)
        pdf.set_text_color(*_MUTED)
        pdf.multi_cell(120, 5, _t(doc.detail), align="L", new_x="LMARGIN", new_y="NEXT")

    pdf.ln(3)
    pdf.set_draw_color(*_LINE)
    pdf.line(20, pdf.get_y(), 190, pdf.get_y())
    pdf.ln(1)
    _amount_row(pdf, "Base imponible", format_money(doc.base_cents, doc.currency))
    _amount_row(pdf, f"IVA ({_rate(doc.vat_rate)} %)", format_money(doc.vat_cents, doc.currency))
    _amount_row(pdf, "TOTAL", format_money(doc.total_cents, doc.currency), bold=True, fill=True)

    # ── Signature (service invoices) ──────────────────────────────────────
    if doc.signature_png or doc.signed_at:
        _section_title(pdf, "Conformidad")
        pdf.set_font("Helvetica", size=10)
        pdf.set_text_color(*_TEXT)
        if doc.signature_png:
            pdf.cell(0, 6, _t("Firma de la persona usuaria (contrato de actividad):"), new_x="LMARGIN", new_y="NEXT")
            try:
                pdf.image(io.BytesIO(doc.signature_png), x=20, w=70, h=26)
            except Exception as exc:  # a corrupt image must not break the invoice
                logger.warning("Could not embed signature in invoice %s: %s", doc.invoice_number, exc)
        if doc.signed_at:
            pdf.set_font("Helvetica", size=9)
            pdf.set_text_color(*_MUTED)
            pdf.cell(0, 6, _t(f"Contrato de actividad firmado electrónicamente el {format_short_date(doc.signed_at)}."),
                     new_x="LMARGIN", new_y="NEXT")

    return bytes(pdf.output())
