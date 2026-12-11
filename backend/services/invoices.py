"""Invoices (facturas) — issues #70 / #98.

Issuing, rectifying and cancelling go through the SQL functions of migration
022 (atomic numbering, immutable invoices). This module calls them, translates
their errors and builds the PDFs and the booking-level billing info.
"""
from __future__ import annotations

import logging
from typing import Optional

from fastapi import HTTPException, status
from postgrest import APIError as PostgrestAPIError

from models.invoice import Invoice
from services.invoice_pdf import InvoiceDoc, generate_invoice_pdf

logger = logging.getLogger(__name__)

_RPC_ERRORS: dict[str, tuple[int, str]] = {
    "BOOKING_NOT_FOUND": (status.HTTP_404_NOT_FOUND, "Booking not found"),
    "BOOKING_NOT_COMPLETED": (status.HTTP_409_CONFLICT, "Only completed bookings can be invoiced"),
    "BOOKING_PAID_WITH_VOUCHER": (status.HTTP_409_CONFLICT, "Booking paid with a voucher: the voucher is invoiced"),
    "BOOKING_NO_PRICE": (status.HTTP_409_CONFLICT, "Booking has no price"),
    "VOUCHER_NOT_FOUND": (status.HTTP_404_NOT_FOUND, "Voucher not found"),
    "INVOICE_NOT_FOUND": (status.HTTP_404_NOT_FOUND, "Invoice not found"),
    "INVOICE_NOT_ISSUED": (status.HTTP_409_CONFLICT, "Invoice already rectified"),
    "INVALID_AMOUNT": (status.HTTP_400_BAD_REQUEST, "Invalid amount"),
    "BILLING_NOT_CONFIGURED": (status.HTTP_409_CONFLICT, "Billing settings are missing"),
    "INVOICE_IMMUTABLE": (status.HTTP_409_CONFLICT, "Invoices can't be modified"),
}
_INVALID_TEXT_REPRESENTATION = "22P02"


def call_billing_rpc(supabase, fn: str, params: dict) -> dict:
    try:
        result = supabase.rpc(fn, params).execute()
    except PostgrestAPIError as exc:
        message = getattr(exc, "message", None) or str(exc)
        for code, (http_status, detail) in _RPC_ERRORS.items():
            if code in message:
                raise HTTPException(status_code=http_status, detail=detail) from exc
        if getattr(exc, "code", None) == _INVALID_TEXT_REPRESENTATION:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found") from exc
        raise
    data = result.data
    if isinstance(data, list):
        data = data[0] if data else None
    if not data:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Billing operation failed")
    return data


def row_to_invoice(row: dict, numbers: Optional[dict[str, str]] = None) -> Invoice:
    numbers = numbers or {}
    rectifies = row.get("rectifies_invoice_id")
    return Invoice(
        id=str(row["id"]),
        invoice_number=row["invoice_number"],
        kind=row["kind"],
        rectification_type=row.get("rectification_type"),
        status=row["status"],
        issue_date=str(row["issue_date"]),
        owner_id=str(row["owner_id"]) if row.get("owner_id") else None,
        booking_id=str(row["booking_id"]) if row.get("booking_id") else None,
        voucher_id=str(row["voucher_id"]) if row.get("voucher_id") else None,
        rectifies_invoice_id=str(rectifies) if rectifies else None,
        rectifies_invoice_number=numbers.get(str(rectifies)) if rectifies else None,
        rectification_reason=row.get("rectification_reason"),
        recipient_name=row["recipient_name"],
        recipient_tax_id=row.get("recipient_tax_id") or "",
        recipient_address=row.get("recipient_address") or "",
        recipient_email=row.get("recipient_email") or "",
        concept=row["concept"],
        detail=row.get("detail"),
        base_cents=row["base_cents"],
        vat_rate=float(row["vat_rate"]),
        vat_cents=row["vat_cents"],
        total_cents=row["total_cents"],
        currency=row.get("currency") or "EUR",
    )


def with_rectified_numbers(supabase, rows: list[dict]) -> list[Invoice]:
    """Converts rows, resolving the number of the invoice each rectificative rectifies."""
    ids = list({str(r["rectifies_invoice_id"]) for r in rows if r.get("rectifies_invoice_id")})
    numbers: dict[str, str] = {}
    if ids:
        res = supabase.table("invoices").select("id, invoice_number").in_("id", ids).execute()
        numbers = {str(r["id"]): r["invoice_number"] for r in res.data or []}
    return [row_to_invoice(r, numbers) for r in rows]


# ---------------------------------------------------------------------------
# Automatic issuing (never blocks the operation that triggers it)
# ---------------------------------------------------------------------------
def issue_service_invoice_safely(supabase, booking_id: str, actor_id: str) -> None:
    """Called when a booking becomes Completed. Voucher-paid or unpriced
    bookings are skipped silently; any other failure is logged and the admin
    can issue it later from Administración → Pendientes."""
    row = (
        supabase.table("bookings").select("status, payment_method, unit_price_cents")
        .eq("id", booking_id).limit(1).execute().data
    )
    if not row:
        return
    b = row[0]
    if b.get("status") != "Completed" or b.get("payment_method") == "voucher" or not b.get("unit_price_cents"):
        return
    try:
        call_billing_rpc(supabase, "issue_service_invoice", {"p_booking_id": booking_id, "p_actor_id": actor_id})
    except Exception as exc:
        logger.error("Could not issue invoice for booking %s: %s", booking_id, exc)


def issue_voucher_invoice_safely(supabase, voucher_id: str, actor_id: str) -> None:
    try:
        call_billing_rpc(supabase, "issue_voucher_invoice", {"p_voucher_id": voucher_id, "p_actor_id": actor_id})
    except Exception as exc:
        logger.error("Could not issue invoice for voucher %s: %s", voucher_id, exc)


# ---------------------------------------------------------------------------
# Booking-level billing info (list + detail)
# ---------------------------------------------------------------------------
def booking_billing_info(supabase, rows: list[dict]) -> dict[str, dict]:
    """For each booking row: the valid invoice (service invoice for single
    payments, voucher invoice for voucher payments) and, for voucher payments,
    the voucher name and the service number within the voucher."""
    info: dict[str, dict] = {str(r["id"]): {} for r in rows}
    if not rows:
        return info

    booking_ids = [str(r["id"]) for r in rows]
    voucher_ids = list({str(r["voucher_id"]) for r in rows if r.get("payment_method") == "voucher" and r.get("voucher_id")})

    by_booking: dict[str, dict] = {}
    res = (
        supabase.table("invoices").select("id, invoice_number, booking_id")
        .in_("booking_id", booking_ids).eq("status", "issued").execute()
    )
    for inv in res.data or []:
        by_booking[str(inv["booking_id"])] = inv

    by_voucher: dict[str, dict] = {}
    vouchers: dict[str, dict] = {}
    positions: dict[str, int] = {}
    if voucher_ids:
        res = (
            supabase.table("invoices").select("id, invoice_number, voucher_id")
            .in_("voucher_id", voucher_ids).eq("status", "issued").is_("booking_id", "null").execute()
        )
        for inv in res.data or []:
            by_voucher[str(inv["voucher_id"])] = inv
        res = supabase.table("vouchers").select("id, name, services_total").in_("id", voucher_ids).execute()
        vouchers = {str(v["id"]): v for v in res.data or []}
        res = (
            supabase.table("voucher_movements").select("voucher_id, booking_id")
            .in_("voucher_id", voucher_ids).eq("kind", "consume").order("created_at").execute()
        )
        counters: dict[str, int] = {}
        for m in res.data or []:
            vid = str(m["voucher_id"])
            counters[vid] = counters.get(vid, 0) + 1
            if m.get("booking_id"):
                positions[str(m["booking_id"])] = counters[vid]

    for r in rows:
        bid = str(r["id"])
        if r.get("payment_method") == "voucher" and r.get("voucher_id"):
            vid = str(r["voucher_id"])
            v = vouchers.get(vid) or {}
            inv = by_voucher.get(vid)
            info[bid] = {
                "voucher_name": v.get("name"),
                "voucher_service_number": positions.get(bid),
                "voucher_services_total": v.get("services_total"),
                "invoice_id": str(inv["id"]) if inv else None,
                "invoice_number": inv["invoice_number"] if inv else None,
            }
        else:
            inv = by_booking.get(bid)
            info[bid] = {
                "invoice_id": str(inv["id"]) if inv else None,
                "invoice_number": inv["invoice_number"] if inv else None,
            }
    return info


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------
def _signature(supabase, booking_id: str) -> Optional[bytes]:
    try:
        return supabase.storage.from_("booking-contracts").download(f"{booking_id}/signature.png") or None
    except Exception:
        return None


def invoice_pdf(supabase, invoice_id: str) -> tuple[str, bytes, dict]:
    """Returns (filename, pdf bytes, invoice row)."""
    try:
        res = supabase.table("invoices").select("*").eq("id", invoice_id).limit(1).execute()
    except PostgrestAPIError:
        res = None
    if not res or not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")
    row = res.data[0]

    rectified_number = rectified_date = None
    if row.get("rectifies_invoice_id"):
        orig = (
            supabase.table("invoices").select("invoice_number, issue_date")
            .eq("id", row["rectifies_invoice_id"]).limit(1).execute().data
        )
        if orig:
            rectified_number, rectified_date = orig[0]["invoice_number"], str(orig[0]["issue_date"])

    signature = signed_at = None
    if row.get("booking_id") and row["kind"] in ("service", "rectificative") and row.get("total_cents", 0) > 0:
        booking = supabase.table("bookings").select("signed_at").eq("id", row["booking_id"]).limit(1).execute().data
        signed_at = str(booking[0]["signed_at"]) if booking and booking[0].get("signed_at") else None
        signature = _signature(supabase, str(row["booking_id"]))

    doc = InvoiceDoc(
        invoice_number=row["invoice_number"],
        kind=row["kind"],
        issue_date=str(row["issue_date"]),
        issuer_name=row["issuer_name"],
        issuer_tax_id=row["issuer_tax_id"],
        issuer_address=row["issuer_address"],
        issuer_phone=row["issuer_phone"],
        issuer_email=row["issuer_email"],
        recipient_name=row["recipient_name"],
        recipient_tax_id=row.get("recipient_tax_id") or "",
        recipient_address=row.get("recipient_address") or "",
        recipient_email=row.get("recipient_email") or "",
        concept=row["concept"],
        detail=row.get("detail"),
        base_cents=row["base_cents"],
        vat_rate=float(row["vat_rate"]),
        vat_cents=row["vat_cents"],
        total_cents=row["total_cents"],
        currency=row.get("currency") or "EUR",
        rectification_type=row.get("rectification_type"),
        rectified_number=rectified_number,
        rectified_issue_date=rectified_date,
        rectification_reason=row.get("rectification_reason"),
        signature_png=signature,
        signed_at=signed_at,
    )
    return f"factura-{row['invoice_number']}.pdf", generate_invoice_pdf(doc), row


def pdf_response_headers(filename: str) -> dict[str, str]:
    return {"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"}
