"""#68 — Bookings reports (admin), exported as Excel (openpyxl) or PDF (fpdf2).

Two layouts:
- ``detail``: every booking matching the filters plus a summary per service
  user (count of services in the period).
- ``daily``: the day sheet for the team's daily tasks — bookings grouped by
  day and ordered by time, with phones, address, observations and a "done"
  box. Cancelled bookings are left out unless a status filter asks for them.

Every document carries the company logo (services/branding.py).
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Iterable, Literal, Optional
from zoneinfo import ZoneInfo

from fpdf import FPDF
from fpdf.fonts import FontFace
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from services.branding import BRAND_HEX, BRAND_RGB, LOGO_PNG, pdf_logo
from services.invoice_pdf import _t

Layout = Literal["detail", "daily"]

PAGE_SIZE = 1000
MADRID = ZoneInfo("Europe/Madrid")

STATUS_LABELS = {
    "Approved": "Aprobada",
    "Pending": "Pendiente de confirmación",
    "Completed": "Completada",
    "Cancelled": "Cancelada",
    "SignPending": "Firma pendiente",
}

REASON_LABELS = {
    "medical_appointment": "Cita médica",
    "physiotherapy": "Fisioterapia",
    "dialysis": "Diálisis",
    "hospital_admission": "Ingreso hospitalario",
    "administrative": "Gestión administrativa",
    "other": "Otro",
}

PAYMENT_LABELS = {"single": "Pago único", "voucher": "Bono"}

WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]
MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
          "septiembre", "octubre", "noviembre", "diciembre"]

# Statuses still to be done (neither completed nor cancelled).
OPEN_STATUSES = {"Approved", "Pending", "SignPending"}


@dataclass
class ReportFilters:
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    statuses: list[str] = field(default_factory=list)
    owner_ids: list[str] = field(default_factory=list)
    prm_ids: list[str] = field(default_factory=list)
    reasons: list[str] = field(default_factory=list)
    payment_method: Optional[str] = None
    demo: bool = False


@dataclass
class ReportRow:
    date: str
    start_time: str
    end_time: str
    prm_id: str
    prm_name: str
    prm_phone: str
    owner_id: Optional[str]
    owner_name: str
    owner_phone: str
    address: str
    status: str
    reason: str
    payment: str
    voucher_name: str
    amount_cents: Optional[int]
    currency: str
    observations: str

    @property
    def payment_label(self) -> str:
        return self.payment + (f" ({self.voucher_name})" if self.voucher_name else "")

    @property
    def schedule(self) -> str:
        return f"{self.start_time}-{self.end_time}" if self.end_time else self.start_time


@dataclass
class SummaryRow:
    prm_name: str
    owner_name: str
    total: int = 0
    completed: int = 0
    open: int = 0
    cancelled: int = 0
    single_completed_cents: int = 0


@dataclass
class BookingReport:
    layout: Layout
    filters: ReportFilters
    filter_labels: list[tuple[str, str]]
    rows: list[ReportRow]
    summary: list[SummaryRow]
    generated_at: datetime

    @property
    def title(self) -> str:
        return "Hoja de servicios" if self.layout == "daily" else "Report de reservas"

    @property
    def totals(self) -> SummaryRow:
        total = SummaryRow(prm_name="Total", owner_name="")
        for s in self.summary:
            total.total += s.total
            total.completed += s.completed
            total.open += s.open
            total.cancelled += s.cancelled
            total.single_completed_cents += s.single_completed_cents
        return total

    def by_day(self) -> list[tuple[str, list[ReportRow]]]:
        days: dict[str, list[ReportRow]] = {}
        for row in self.rows:
            days.setdefault(row.date, []).append(row)
        return list(days.items())


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------

def _full_name(profile: dict) -> str:
    return " ".join(x for x in [profile.get("first_name") or "", profile.get("last_name") or ""] if x).strip()


def _short_date(value: str) -> str:
    try:
        return date.fromisoformat(value[:10]).strftime("%d/%m/%Y")
    except ValueError:
        return value


def long_date(value: str) -> str:
    """'2026-12-14' → 'Lunes, 14 de diciembre de 2026'."""
    try:
        d = date.fromisoformat(value[:10])
    except ValueError:
        return value
    return f"{WEEKDAYS[d.weekday()]}, {d.day} de {MONTHS[d.month - 1]} de {d.year}"


def _fetch_bookings(supabase, f: ReportFilters, exclude_cancelled: bool) -> list[dict]:
    rows: list[dict] = []
    offset = 0
    while True:
        query = (
            supabase.table("bookings")
            .select("*, prms(name, phone)")
            .eq("is_demo", f.demo)
            .order("date")
            .order("start_time")
        )
        if f.date_from:
            query = query.gte("date", f.date_from)
        if f.date_to:
            query = query.lte("date", f.date_to)
        if f.statuses:
            query = query.in_("status", f.statuses)
        elif exclude_cancelled:
            query = query.neq("status", "Cancelled")
        if f.owner_ids:
            query = query.in_("created_by", f.owner_ids)
        if f.prm_ids:
            query = query.in_("prm_id", f.prm_ids)
        if f.reasons:
            query = query.in_("service_reason", f.reasons)
        if f.payment_method:
            query = query.eq("payment_method", f.payment_method)
        page = query.range(offset, offset + PAGE_SIZE - 1).execute().data or []
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        offset += PAGE_SIZE


def _by_id(supabase, table: str, ids: Iterable[str], columns: str) -> dict[str, dict]:
    ids = [i for i in set(ids) if i]
    result: dict[str, dict] = {}
    for start in range(0, len(ids), 200):
        chunk = ids[start:start + 200]
        for item in supabase.table(table).select(columns).in_("id", chunk).execute().data or []:
            result[str(item["id"])] = item
    return result


def build_report(supabase, f: ReportFilters, layout: Layout = "detail") -> BookingReport:
    raw = _fetch_bookings(supabase, f, exclude_cancelled=layout == "daily")
    owners = _by_id(supabase, "profiles", (str(r["created_by"]) for r in raw if r.get("created_by")),
                    "id, first_name, last_name, phone")
    vouchers = _by_id(supabase, "vouchers", (str(r["voucher_id"]) for r in raw if r.get("voucher_id")), "id, name")

    rows: list[ReportRow] = []
    for r in raw:
        owner_id = str(r["created_by"]) if r.get("created_by") else None
        owner = owners.get(owner_id or "", {})
        prm = r.get("prms") or {}
        reason = REASON_LABELS.get(r.get("service_reason") or "", "")
        if r.get("service_reason_notes"):
            reason = f"{reason} · {r['service_reason_notes']}" if reason else r["service_reason_notes"]
        payment_method = r.get("payment_method")
        rows.append(ReportRow(
            date=str(r["date"]),
            start_time=str(r.get("start_time") or "")[:5],
            end_time=str(r.get("end_time") or "")[:5],
            prm_id=str(r.get("prm_id") or ""),
            prm_name=prm.get("name") or "",
            prm_phone=prm.get("phone") or "",
            owner_id=owner_id,
            owner_name=_full_name(owner),
            owner_phone=owner.get("phone") or "",
            address=r.get("address") or "",
            status=r.get("status") or "",
            reason=reason,
            payment=PAYMENT_LABELS.get(payment_method or "", ""),
            voucher_name=(vouchers.get(str(r.get("voucher_id") or "")) or {}).get("name") or "",
            # Voucher bookings are paid by the voucher, not per service.
            amount_cents=r.get("unit_price_cents") if payment_method != "voucher" else None,
            currency=r.get("currency") or "EUR",
            observations=r.get("observations") or "",
        ))

    by_prm: dict[str, SummaryRow] = {}
    for row in rows:
        s = by_prm.setdefault(row.prm_id, SummaryRow(prm_name=row.prm_name, owner_name=row.owner_name))
        s.total += 1
        if row.status == "Completed":
            s.completed += 1
            if row.amount_cents is not None:
                s.single_completed_cents += row.amount_cents
        elif row.status == "Cancelled":
            s.cancelled += 1
        elif row.status in OPEN_STATUSES:
            s.open += 1
    summary = sorted(by_prm.values(), key=lambda s: (-s.total, s.prm_name.lower()))

    labels: list[tuple[str, str]] = []
    if f.date_from and f.date_to and f.date_from == f.date_to:
        labels.append(("Fecha", _short_date(f.date_from)))
    elif f.date_from or f.date_to:
        labels.append(("Periodo", f"{_short_date(f.date_from) if f.date_from else '…'} – "
                                  f"{_short_date(f.date_to) if f.date_to else '…'}"))
    if f.statuses:
        labels.append(("Estado", ", ".join(STATUS_LABELS.get(s, s) for s in f.statuses)))
    elif layout == "daily":
        labels.append(("Estado", "Sin canceladas"))
    if f.owner_ids:
        names = _by_id(supabase, "profiles", f.owner_ids, "id, first_name, last_name")
        labels.append(("Responsable", ", ".join(_full_name(names.get(i, {})) or i for i in f.owner_ids)))
    if f.prm_ids:
        prms = _by_id(supabase, "prms", f.prm_ids, "id, name")
        labels.append(("Usuario del servicio", ", ".join((prms.get(i) or {}).get("name") or i for i in f.prm_ids)))
    if f.reasons:
        labels.append(("Motivo", ", ".join(REASON_LABELS.get(x, x) for x in f.reasons)))
    if f.payment_method:
        labels.append(("Forma de pago", PAYMENT_LABELS.get(f.payment_method, f.payment_method)))
    if f.demo:
        labels.append(("Datos", "Modo demo"))

    return BookingReport(
        layout=layout,
        filters=f,
        filter_labels=labels,
        rows=rows,
        summary=summary,
        generated_at=datetime.now(MADRID),
    )


def report_filename(report: BookingReport, ext: str) -> str:
    f = report.filters
    prefix = "hoja-servicios" if report.layout == "daily" else "reservas"
    span = ""
    if f.date_from and f.date_from == f.date_to:
        span = f"-{f.date_from}"
    elif f.date_from or f.date_to:
        span = f"-{f.date_from or 'inicio'}_{f.date_to or 'hoy'}"
    return f"{prefix}{span}-{report.generated_at:%Y%m%d-%H%M}.{ext}"


def report_preview(report: BookingReport) -> dict:
    """Small JSON summary for the admin screen before downloading."""
    totals = report.totals
    return {
        "total": totals.total,
        "completed": totals.completed,
        "open": totals.open,
        "cancelled": totals.cancelled,
        "single_completed_cents": totals.single_completed_cents,
        "service_users": [
            {
                "prm_name": s.prm_name,
                "owner_name": s.owner_name,
                "total": s.total,
                "completed": s.completed,
                "open": s.open,
                "cancelled": s.cancelled,
            }
            for s in report.summary
        ],
    }


# ---------------------------------------------------------------------------
# Excel
# ---------------------------------------------------------------------------

_HEADER_FILL = PatternFill("solid", fgColor=BRAND_HEX)
_DAY_FILL = PatternFill("solid", fgColor="EDE6F3")
_HEADER_FONT = Font(bold=True, color="FFFFFF")
_TOTAL_FONT = Font(bold=True)
_THIN = Side(style="thin", color="D9D2E3")
_BORDER = Border(bottom=_THIN)
_BOX = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_EUR_FORMAT = '#,##0.00 "€"'
_LOGO_ROWS = 4  # rows kept free at the top for the logo


def _write_title(ws, title: str, report: BookingReport) -> int:
    """Logo at the top left, title and filters on its right. Returns the next free row."""
    logo = XLImage(str(LOGO_PNG))
    logo.width, logo.height = 116, 75  # px, keeps the logo's aspect ratio
    ws.add_image(logo, "A1")
    for r in range(1, _LOGO_ROWS + 1):
        ws.row_dimensions[r].height = 20
    col = 3  # title to the right of the logo
    ws.cell(row=1, column=col, value=title).font = Font(bold=True, size=14, color=BRAND_HEX)
    ws.cell(row=2, column=col, value=f"Generado el {report.generated_at:%d/%m/%Y %H:%M}").font = \
        Font(italic=True, color="666666")
    labels = report.filter_labels or [("Filtros", "Ninguno (todas las reservas)")]
    ws.cell(row=3, column=col, value="   ·   ".join(f"{k}: {v}" for k, v in labels)).font = Font(color="444444")
    return _LOGO_ROWS + 2


def _write_header(ws, row: int, headers: list[str]) -> None:
    for col, header in enumerate(headers, start=1):
        cell = ws.cell(row=row, column=col, value=header)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = Alignment(vertical="center", wrap_text=True)


def _set_widths(ws, widths: list[int]) -> None:
    for col, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col)].width = width


def _summary_sheet(wb: Workbook, report: BookingReport) -> None:
    ws = wb.create_sheet("Resumen por usuario")
    headers = ["Usuario del servicio", "Responsable", "Reservas", "Completadas", "Por realizar",
               "Canceladas", "Importe pago único completadas"]
    header_row = _write_title(ws, "Servicios por usuario del servicio", report)
    _write_header(ws, header_row, headers)
    r_idx = header_row
    for r_idx, s in enumerate(report.summary + [report.totals], start=header_row + 1):
        values = [s.prm_name, s.owner_name, s.total, s.completed, s.open, s.cancelled,
                  s.single_completed_cents / 100]
        for col, value in enumerate(values, start=1):
            ws.cell(row=r_idx, column=col, value=value).border = _BORDER
        ws.cell(row=r_idx, column=7).number_format = _EUR_FORMAT
    for col in range(1, len(headers) + 1):
        ws.cell(row=r_idx, column=col).font = _TOTAL_FONT
    _set_widths(ws, [28, 26, 11, 13, 13, 12, 22])
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)


def _detail_sheet(ws, report: BookingReport) -> None:
    ws.title = "Reservas"
    headers = ["Fecha", "Hora inicio", "Hora fin", "Usuario del servicio", "Responsable", "Dirección",
               "Estado", "Motivo", "Forma de pago", "Bono", "Importe (IVA incl.)", "Observaciones"]
    header_row = _write_title(ws, report.title, report)
    _write_header(ws, header_row, headers)
    for i, r in enumerate(report.rows, start=header_row + 1):
        values = [
            date.fromisoformat(r.date) if r.date else None,
            r.start_time, r.end_time, r.prm_name, r.owner_name, r.address,
            STATUS_LABELS.get(r.status, r.status), r.reason, r.payment, r.voucher_name,
            r.amount_cents / 100 if r.amount_cents is not None else None,
            r.observations,
        ]
        for col, value in enumerate(values, start=1):
            cell = ws.cell(row=i, column=col, value=value)
            cell.border = _BORDER
            cell.alignment = Alignment(vertical="top", wrap_text=col in (6, 8, 12))
        ws.cell(row=i, column=1).number_format = "DD/MM/YYYY"
        ws.cell(row=i, column=11).number_format = _EUR_FORMAT
    _set_widths(ws, [12, 11, 10, 26, 24, 40, 22, 28, 14, 18, 16, 40])
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    if report.rows:
        ws.auto_filter.ref = f"A{header_row}:{get_column_letter(len(headers))}{header_row + len(report.rows)}"


def _daily_sheet(ws, report: BookingReport) -> None:
    ws.title = "Hoja de servicios"
    headers = ["Hora", "Usuario del servicio", "Teléfono", "Dirección", "Motivo", "Responsable",
               "Teléfono responsable", "Pago", "Estado", "Observaciones", "Hecho"]
    row = _write_title(ws, report.title, report)
    if not report.rows:
        ws.cell(row=row, column=1, value="No hay servicios con estos filtros.")
    for day, items in report.by_day():
        ws.cell(row=row, column=1, value=f"{long_date(day)} · {len(items)} servicio(s)").font = \
            Font(bold=True, color=BRAND_HEX, size=12)
        for col in range(1, len(headers) + 1):
            ws.cell(row=row, column=col).fill = _DAY_FILL
        row += 1
        _write_header(ws, row, headers)
        row += 1
        for r in items:
            values = [r.schedule, r.prm_name, r.prm_phone, r.address, r.reason, r.owner_name, r.owner_phone,
                      r.payment_label, STATUS_LABELS.get(r.status, r.status), r.observations, ""]
            for col, value in enumerate(values, start=1):
                cell = ws.cell(row=row, column=col, value=value)
                cell.border = _BORDER
                cell.alignment = Alignment(vertical="top", wrap_text=col in (4, 5, 10))
            ws.cell(row=row, column=len(headers)).border = _BOX
            row += 1
        row += 1
    _set_widths(ws, [12, 26, 14, 40, 24, 22, 14, 18, 18, 40, 7])
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def generate_report_xlsx(report: BookingReport) -> bytes:
    wb = Workbook()
    if report.layout == "daily":
        _daily_sheet(wb.active, report)
    else:
        _detail_sheet(wb.active, report)
        _summary_sheet(wb, report)
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------

_HEADING_STYLE = FontFace(emphasis="BOLD", color=(255, 255, 255), fill_color=BRAND_RGB)


def _money(cents: Optional[int]) -> str:
    if cents is None:
        return ""
    euros, rest = divmod(abs(cents), 100)
    sign = "-" if cents < 0 else ""
    return f"{sign}{euros:,}".replace(",", ".") + f",{rest:02d} EUR"


class _ReportPDF(FPDF):
    def __init__(self, title: str, generated: str):
        super().__init__(orientation="L", unit="mm", format="A4")
        self.doc_title = title
        self.generated = generated
        self.set_auto_page_break(auto=True, margin=14)
        self.set_margins(10, 10, 10)

    def footer(self):
        self.set_y(-10)
        self.set_font("Helvetica", size=7)
        self.set_text_color(120, 120, 120)
        self.cell(0, 5, _t(f"Salvida · {self.doc_title} · {self.generated}"), align="L")
        self.cell(0, 5, f"{self.page_no()}/{{nb}}", align="R")


def _pdf_heading(pdf: _ReportPDF, title: str, report: BookingReport) -> None:
    """Logo on the left, title and filters next to it."""
    top = pdf.get_y()
    logo_h = pdf_logo(pdf, x=pdf.l_margin, y=top, w=30)
    pdf.set_xy(pdf.l_margin + 36, top + 2)
    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(*BRAND_RGB)
    pdf.cell(0, 8, _t(title), new_x="LEFT", new_y="NEXT")
    pdf.set_font("Helvetica", size=8.5)
    pdf.set_text_color(70, 70, 70)
    labels = report.filter_labels or [("Filtros", "Ninguno (todas las reservas)")]
    pdf.multi_cell(0, 4.5, _t("   ·   ".join(f"{k}: {v}" for k, v in labels)), new_x="LEFT", new_y="NEXT")
    pdf.set_y(max(pdf.get_y(), top + logo_h) + 3)
    pdf.set_text_color(0, 0, 0)


def _pdf_detail(pdf: _ReportPDF, report: BookingReport) -> None:
    pdf.add_page()
    _pdf_heading(pdf, f"{report.title} ({len(report.rows)})", report)
    headings = ["Fecha", "Horario", "Usuario del servicio", "Responsable", "Dirección", "Estado",
                "Motivo", "Pago", "Importe", "Observaciones"]
    pdf.set_font("Helvetica", size=7.5)
    with pdf.table(col_widths=(17, 19, 30, 28, 46, 22, 28, 24, 19, 44), text_align="LEFT", line_height=4,
                   headings_style=_HEADING_STYLE, borders_layout="HORIZONTAL_LINES",
                   first_row_as_headings=True, repeat_headings=1) as table:
        table.row([_t(h) for h in headings])
        for r in report.rows:
            table.row([
                _short_date(r.date), r.schedule, _t(r.prm_name), _t(r.owner_name), _t(r.address),
                _t(STATUS_LABELS.get(r.status, r.status)), _t(r.reason), _t(r.payment_label),
                _money(r.amount_cents), _t(r.observations[:300]),
            ])
    if not report.rows:
        pdf.ln(3)
        pdf.cell(0, 6, _t("No hay reservas con estos filtros."), new_x="LMARGIN", new_y="NEXT")

    # Summary per service user
    pdf.add_page()
    _pdf_heading(pdf, "Servicios por usuario del servicio", report)
    pdf.set_font("Helvetica", size=8.5)
    totals = report.totals
    with pdf.table(col_widths=(70, 60, 22, 26, 24, 24, 50),
                   text_align=("LEFT", "LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"), line_height=5,
                   headings_style=_HEADING_STYLE, borders_layout="HORIZONTAL_LINES",
                   first_row_as_headings=True, repeat_headings=1) as table:
        table.row([_t(h) for h in ["Usuario del servicio", "Responsable", "Reservas", "Completadas",
                                    "Por realizar", "Canceladas", "Importe pago único completadas"]])
        for s in report.summary:
            table.row([_t(s.prm_name), _t(s.owner_name), str(s.total), str(s.completed), str(s.open),
                       str(s.cancelled), _money(s.single_completed_cents)])
        pdf.set_font("Helvetica", "B", 8.5)
        table.row(["Total", "", str(totals.total), str(totals.completed), str(totals.open),
                   str(totals.cancelled), _money(totals.single_completed_cents)])


def _pdf_daily(pdf: _ReportPDF, report: BookingReport) -> None:
    """One page per day: the services to do, ordered by time, with a 'done' box."""
    days = report.by_day()
    if not days:
        pdf.add_page()
        _pdf_heading(pdf, report.title, report)
        pdf.set_font("Helvetica", size=10)
        pdf.cell(0, 6, _t("No hay servicios con estos filtros."), new_x="LMARGIN", new_y="NEXT")
        return
    headings = ["Hora", "Usuario del servicio", "Dirección", "Motivo", "Responsable", "Pago", "Estado",
                "Observaciones", "Hecho"]
    for day, items in days:
        pdf.add_page()
        _pdf_heading(pdf, f"{report.title} - {long_date(day)}", report)
        pdf.set_font("Helvetica", "B", 10)
        pdf.set_text_color(*BRAND_RGB)
        pdf.cell(0, 6, _t(f"{len(items)} servicio(s)"), new_x="LMARGIN", new_y="NEXT")
        pdf.set_text_color(0, 0, 0)
        pdf.ln(1)
        pdf.set_font("Helvetica", size=8)
        with pdf.table(col_widths=(19, 38, 48, 30, 34, 22, 22, 50, 14), text_align="LEFT", line_height=4.2,
                       headings_style=_HEADING_STYLE, borders_layout="ALL", first_row_as_headings=True,
                       repeat_headings=1) as table:
            table.row([_t(h) for h in headings])
            for r in items:
                prm = r.prm_name + (f"\nTel. {r.prm_phone}" if r.prm_phone else "")
                owner = r.owner_name + (f"\nTel. {r.owner_phone}" if r.owner_phone else "")
                table.row([
                    r.schedule, _t(prm), _t(r.address), _t(r.reason), _t(owner), _t(r.payment_label),
                    _t(STATUS_LABELS.get(r.status, r.status)), _t(r.observations[:400]), "",
                ])


def generate_report_pdf(report: BookingReport) -> bytes:
    pdf = _ReportPDF(report.title, f"{report.generated_at:%d/%m/%Y %H:%M}")
    pdf.alias_nb_pages()
    if report.layout == "daily":
        _pdf_daily(pdf, report)
    else:
        _pdf_detail(pdf, report)
    return bytes(pdf.output())
