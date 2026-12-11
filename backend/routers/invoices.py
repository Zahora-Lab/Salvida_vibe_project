"""Invoices and billing data — issues #70 / #98.

/api/invoices  — admins search, issue, rectify and cancel invoices; owners
                 can download the PDF of their own invoices.
/api/billing   — admins edit the issuer data and each client's fiscal data.
"""
import re
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from auth.dependencies import get_current_user
from auth.roles import is_admin, require_admin
from db.supabase_client import get_supabase
from models.invoice import (
    BillingProfile,
    BillingProfileUpdate,
    BillingSettings,
    Invoice,
    InvoiceCancel,
    InvoiceIssue,
    InvoicePage,
    InvoiceRectify,
    PendingInvoice,
)
from services.invoices import (
    call_billing_rpc,
    invoice_pdf,
    pdf_response_headers,
    with_rectified_numbers,
)

router = APIRouter()
billing_router = APIRouter()

# Characters that would break a PostgREST or=(…) filter.
_SEARCH_UNSAFE = re.compile(r"[,()*\\]")


def _full_name(p: Optional[dict]) -> Optional[str]:
    if not p:
        return None
    return " ".join(x for x in [p.get("first_name") or "", p.get("last_name") or ""] if x).strip() or None


# ---------------------------------------------------------------------------
# GET /api/invoices  (admin) — search
# ---------------------------------------------------------------------------
@router.get("", response_model=InvoicePage)
def search_invoices(
    q: Optional[str] = Query(None, max_length=100, description="Number, client name or NIF"),
    kind: Optional[str] = Query(None, pattern="^(service|voucher|rectificative)$"),
    invoice_status: Optional[str] = Query(None, alias="status", pattern="^(issued|rectified)$"),
    owner_id: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user: dict = Depends(get_current_user),
):
    require_admin(user)
    supabase = get_supabase()
    query = supabase.table("invoices").select("*", count="exact")
    if q:
        term = _SEARCH_UNSAFE.sub(" ", q).strip()
        if term:
            query = query.or_(
                f"invoice_number.ilike.*{term}*,recipient_name.ilike.*{term}*,recipient_tax_id.ilike.*{term}*"
            )
    if kind:
        query = query.eq("kind", kind)
    if invoice_status:
        query = query.eq("status", invoice_status)
    if owner_id:
        query = query.eq("owner_id", owner_id)
    if date_from:
        query = query.gte("issue_date", date_from)
    if date_to:
        query = query.lte("issue_date", date_to)
    result = (
        query.order("issue_date", desc=True).order("created_at", desc=True)
        .range(offset, offset + limit - 1).execute()
    )
    return InvoicePage(items=with_rectified_numbers(supabase, result.data or []), total=result.count or 0)


# ---------------------------------------------------------------------------
# GET /api/invoices/pending  (admin) — completed single-payment bookings and
# vouchers that still have no invoice (e.g. from before invoicing existed).
# ---------------------------------------------------------------------------
@router.get("/pending", response_model=list[PendingInvoice])
def pending_invoices(user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()

    bookings = (
        supabase.table("bookings")
        .select("id, date, start_time, created_by, unit_price_cents, currency, payment_method, prms(name)")
        .eq("status", "Completed").eq("is_demo", False).not_.is_("unit_price_cents", "null")
        .order("date", desc=True).limit(200).execute().data or []
    )
    bookings = [b for b in bookings if b.get("payment_method") != "voucher"]
    vouchers = (
        supabase.table("vouchers").select("id, name, owner_id, price_cents, currency, created_at")
        .order("created_at", desc=True).limit(200).execute().data or []
    )

    invoiced_bookings: set[str] = set()
    if bookings:
        res = supabase.table("invoices").select("booking_id").eq("kind", "service").in_(
            "booking_id", [b["id"] for b in bookings]).execute()
        invoiced_bookings = {str(r["booking_id"]) for r in res.data or []}
    invoiced_vouchers: set[str] = set()
    if vouchers:
        res = supabase.table("invoices").select("voucher_id").eq("kind", "voucher").in_(
            "voucher_id", [v["id"] for v in vouchers]).execute()
        invoiced_vouchers = {str(r["voucher_id"]) for r in res.data or []}

    bookings = [b for b in bookings if str(b["id"]) not in invoiced_bookings]
    vouchers = [v for v in vouchers if str(v["id"]) not in invoiced_vouchers]

    owner_ids = list({str(b["created_by"]) for b in bookings if b.get("created_by")} |
                     {str(v["owner_id"]) for v in vouchers})
    owners: dict[str, Optional[str]] = {}
    if owner_ids:
        res = supabase.table("profiles").select("id, first_name, last_name").in_("id", owner_ids).execute()
        owners = {str(p["id"]): _full_name(p) for p in res.data or []}

    items = [
        PendingInvoice(
            kind="service", booking_id=str(b["id"]),
            owner_id=str(b["created_by"]) if b.get("created_by") else None,
            owner_name=owners.get(str(b.get("created_by"))),
            description=f"Servicio {str(b.get('start_time') or '')[:5]} - {(b.get('prms') or {}).get('name') or ''}".strip(" -"),
            date=str(b["date"]), total_cents=b["unit_price_cents"], currency=b.get("currency") or "EUR",
        )
        for b in bookings
    ] + [
        PendingInvoice(
            kind="voucher", voucher_id=str(v["id"]), owner_id=str(v["owner_id"]),
            owner_name=owners.get(str(v["owner_id"])), description=v["name"],
            date=str(v["created_at"])[:10], total_cents=v["price_cents"], currency=v.get("currency") or "EUR",
        )
        for v in vouchers
    ]
    return sorted(items, key=lambda i: i.date, reverse=True)


# ---------------------------------------------------------------------------
# POST /api/invoices  (admin) — issue the invoice of a booking or voucher
# ---------------------------------------------------------------------------
@router.post("", response_model=Invoice, status_code=status.HTTP_201_CREATED)
def issue_invoice(body: InvoiceIssue, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    if body.booking_id:
        row = call_billing_rpc(supabase, "issue_service_invoice", {"p_booking_id": body.booking_id, "p_actor_id": user["sub"]})
    else:
        row = call_billing_rpc(supabase, "issue_voucher_invoice", {"p_voucher_id": body.voucher_id, "p_actor_id": user["sub"]})
    return with_rectified_numbers(supabase, [row])[0]


# ---------------------------------------------------------------------------
# GET /api/invoices/{id}  (admin or the invoice's client)
# ---------------------------------------------------------------------------
def _load_invoice(supabase, invoice_id: str, user: dict) -> dict:
    try:
        res = supabase.table("invoices").select("*").eq("id", invoice_id).limit(1).execute()
    except Exception:
        res = None
    if not res or not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")
    row = res.data[0]
    if not is_admin(user) and str(row.get("owner_id")) != user["sub"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
    return row


@router.get("/{invoice_id}", response_model=Invoice)
def get_invoice(invoice_id: str, user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    return with_rectified_numbers(supabase, [_load_invoice(supabase, invoice_id, user)])[0]


@router.get("/{invoice_id}/pdf")
def get_invoice_pdf(invoice_id: str, user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    _load_invoice(supabase, invoice_id, user)
    filename, pdf, _ = invoice_pdf(supabase, invoice_id)
    return Response(content=pdf, media_type="application/pdf", headers=pdf_response_headers(filename))


# ---------------------------------------------------------------------------
# POST /api/invoices/{id}/rectify  (admin) — substitution rectificative
# POST /api/invoices/{id}/cancel   (admin) — cancelling rectificative
# ---------------------------------------------------------------------------
@router.post("/{invoice_id}/rectify", response_model=Invoice, status_code=status.HTTP_201_CREATED)
def rectify_invoice(invoice_id: str, body: InvoiceRectify, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    row = call_billing_rpc(supabase, "rectify_invoice", {
        "p_invoice_id": invoice_id,
        "p_actor_id": user["sub"],
        "p_reason": body.reason,
        "p_recipient_name": body.recipient_name,
        "p_recipient_tax_id": body.recipient_tax_id,
        "p_recipient_address": body.recipient_address,
        "p_recipient_email": body.recipient_email,
        "p_concept": body.concept,
        "p_detail": body.detail,
        "p_total_cents": body.total_cents,
    })
    return with_rectified_numbers(supabase, [row])[0]


@router.post("/{invoice_id}/cancel", response_model=Invoice, status_code=status.HTTP_201_CREATED)
def cancel_invoice(invoice_id: str, body: InvoiceCancel, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    row = call_billing_rpc(supabase, "cancel_invoice", {
        "p_invoice_id": invoice_id, "p_actor_id": user["sub"], "p_reason": body.reason,
    })
    return with_rectified_numbers(supabase, [row])[0]


# ===========================================================================
# /api/billing
# ===========================================================================
_SETTINGS_FIELDS = list(BillingSettings.model_fields)


@billing_router.get("/settings", response_model=BillingSettings)
def get_billing_settings(user: dict = Depends(get_current_user)):
    require_admin(user)
    res = get_supabase().table("billing_settings").select(",".join(_SETTINGS_FIELDS)).eq("id", 1).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Billing settings are missing")
    row = res.data[0]
    row["vat_rate"] = float(row["vat_rate"])
    return BillingSettings(**row)


@billing_router.put("/settings", response_model=BillingSettings)
def update_billing_settings(body: BillingSettings, user: dict = Depends(get_current_user)):
    """Affects invoices issued from now on; issued invoices keep their snapshot."""
    require_admin(user)
    supabase = get_supabase()
    supabase.table("billing_settings").upsert({
        **body.model_dump(), "id": 1, "updated_by": user["sub"],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }).execute()
    return body


@billing_router.get("/profiles/{owner_id}", response_model=BillingProfile)
def get_billing_profile(owner_id: str, user: dict = Depends(get_current_user)):
    require_admin(user)
    supabase = get_supabase()
    res = supabase.table("billing_profiles").select("*").eq("owner_id", owner_id).limit(1).execute()
    if res.data:
        row = res.data[0]
        return BillingProfile(**{k: row.get(k) or "" for k in BillingProfileUpdate.model_fields}, owner_id=owner_id)
    # Nothing saved yet: suggest the profile data.
    prof = (
        supabase.table("profiles").select("first_name, last_name, dni, email, municipality")
        .eq("id", owner_id).limit(1).execute().data
    )
    if not prof:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    p = prof[0]
    return BillingProfile(
        owner_id=owner_id, legal_name=_full_name(p) or "-", tax_id=p.get("dni") or "",
        city=p.get("municipality") or "", email=p.get("email") or "", saved=False,
    )


@billing_router.put("/profiles/{owner_id}", response_model=BillingProfile)
def update_billing_profile(owner_id: str, body: BillingProfileUpdate, user: dict = Depends(get_current_user)):
    """Affects invoices issued from now on; to fix an issued one, rectify it."""
    require_admin(user)
    supabase = get_supabase()
    exists = supabase.table("profiles").select("id").eq("id", owner_id).limit(1).execute()
    if not exists.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    supabase.table("billing_profiles").upsert(
        {**body.model_dump(), "owner_id": owner_id, "updated_by": user["sub"],
         "updated_at": datetime.now(timezone.utc).isoformat()}
    ).execute()
    return BillingProfile(**body.model_dump(), owner_id=owner_id)
