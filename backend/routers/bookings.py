from fastapi import APIRouter, BackgroundTasks, HTTPException, Response, status, Depends, Query
from typing import Optional, List
from datetime import datetime, timezone
from db.supabase_client import get_supabase
from models.booking import (
    Booking, BookingCreate, BookingUpdate,
    BookingStatusUpdate, BookingCancel, BookingSign, BookingVoucherRefund,
)
from services.contract_pdf import generate_contract_pdf
from services.invoices import (
    booking_billing_info,
    invoice_pdf,
    issue_service_invoice_safely,
    pdf_response_headers,
)
from services.pricing import get_current_unit_price
from services.vouchers import call_voucher_rpc
from auth.dependencies import get_current_user
from auth.roles import is_admin, require_admin
from services.notifications import send_push_to_user
from services.email import send_review_request
import base64
import logging

logger = logging.getLogger(__name__)

router = APIRouter()


def _push_booking_update(user_id: str, title: str, body: str, data: Optional[dict] = None) -> None:
    """
    Sends a push notification to *user_id* if their notification_prefs.push is true.
    Designed to run as a FastAPI BackgroundTask (fire-and-forget).
    """
    supabase = get_supabase()
    profile_res = supabase.table("profiles").select("notification_prefs").eq("id", user_id).single().execute()
    if not profile_res.data:
        return
    prefs = profile_res.data.get("notification_prefs") or {}
    if prefs.get("push", False):
        send_push_to_user(user_id, title, body, data)


def _row_to_booking(row: dict, prm_name: str = "", prm_avatar: Optional[str] = None, owner_name: Optional[str] = None) -> Booking:
    return Booking(
        id=str(row["id"]),
        prmId=row["prm_id"],
        prmName=prm_name,
        prmAvatar=prm_avatar,
        startTime=str(row.get("start_time", ""))[:5],
        endTime=str(row.get("end_time", ""))[:5],
        date=str(row["date"]),
        address=row.get("address", ""),
        addressId=row.get("address_id"),
        lat=row.get("lat"),
        lng=row.get("lng"),
        status=row.get("status", "Pending"),
        service_reason=row.get("service_reason"),
        service_reason_notes=row.get("service_reason_notes"),
        observations=row.get("observations"),
        is_demo=row.get("is_demo", False),
        created_by_admin=row.get("created_by_admin", False),
        owner_name=owner_name,
        signed_at=row.get("signed_at"),
        signature_url=row.get("signature_url"),
        unit_price_cents=row.get("unit_price_cents"),
        currency=row.get("currency"),
        payment_method=row.get("payment_method"),
        voucher_id=str(row["voucher_id"]) if row.get("voucher_id") else None,
        voucher_refunded_at=str(row["voucher_refunded_at"]) if row.get("voucher_refunded_at") else None,
    )


def _assert_booking_access(booking_id: str, user: dict, supabase) -> None:
    """Raises 403 if a non-admin user tries to access a booking they don't own."""
    if is_admin(user):
        return
    row = supabase.table("bookings").select("created_by").eq("id", booking_id).single().execute()
    if not row.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    if row.data.get("created_by") != user["sub"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")


def _assert_status_change_allowed(booking_id: str, new_status: Optional[str], supabase) -> None:
    """#71: once its service went back to the voucher, a booking stays cancelled."""
    if not new_status or new_status == "Cancelled":
        return
    row = supabase.table("bookings").select("voucher_refunded_at").eq("id", booking_id).limit(1).execute()
    if row.data and row.data[0].get("voucher_refunded_at"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Service already returned to the voucher; create a new booking instead",
        )


def _fetch_full_booking(booking_id: str, supabase) -> Booking:
    result = (
        supabase.table("bookings")
        .select("*, prms(name, avatar)")
        .eq("id", booking_id)
        .single()
        .execute()
    )
    if not result.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")

    row = result.data
    prm = row.get("prms") or {}
    booking = _row_to_booking(row, prm.get("name", ""), prm.get("avatar"))
    return booking.model_copy(update=booking_billing_info(supabase, [row]).get(str(row["id"]), {}))


def _visible_to(booking: Booking, user: dict) -> Booking:
    """Observations are internal notes: only admins/superadmins can see them."""
    if is_admin(user) or booking.observations is None:
        return booking
    return booking.model_copy(update={"observations": None})


# ---------------------------------------------------------------------------
# GET /api/bookings
# ---------------------------------------------------------------------------
@router.get("", response_model=list[Booking])
async def list_bookings(
    date: Optional[str] = Query(None, description="Filter by exact date (YYYY-MM-DD)"),
    date_from: Optional[str] = Query(None, description="Filter from date inclusive (YYYY-MM-DD)"),
    date_to: Optional[str] = Query(None, description="Filter to date inclusive (YYYY-MM-DD)"),
    booking_status: Optional[List[str]] = Query(None, alias="status"),
    prm_id: Optional[List[str]] = Query(None),
    owner_id: Optional[List[str]] = Query(None, description="Admin only: filter by booking owner (created_by)"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    demo_filter = user.get("demo_mode_active", False)
    query = (
        supabase.table("bookings")
        .select("*, prms(name, avatar)")
        .order("date")
        .order("start_time")
        .eq("is_demo", demo_filter)
    )

    if not is_admin(user):
        query = query.eq("created_by", user["sub"])
    elif owner_id:
        query = query.in_("created_by", owner_id)

    if date:
        query = query.eq("date", date)
    if date_from:
        query = query.gte("date", date_from)
    if date_to:
        query = query.lte("date", date_to)
    if booking_status:
        query = query.in_("status", booking_status)
    if prm_id:
        query = query.in_("prm_id", prm_id)

    query = query.range(offset, offset + limit - 1)
    result = query.execute()

    rows = result.data or []

    # Enrich with owner names for admins
    owner_map: dict = {}
    if is_admin(user):
        created_by_ids = list({r["created_by"] for r in rows if r.get("created_by")})
        if created_by_ids:
            profiles_res = supabase.table("profiles").select("id, first_name, last_name").in_("id", created_by_ids).execute()
            for p in (profiles_res.data or []):
                parts = [p.get("first_name") or "", p.get("last_name") or ""]
                name = " ".join(x for x in parts if x).strip()
                if name:
                    owner_map[p["id"]] = name

    billing = booking_billing_info(supabase, rows)
    bookings = []
    for row in rows:
        prm = row.get("prms") or {}
        owner_name = owner_map.get(row.get("created_by")) if owner_map else None
        booking = _row_to_booking(row, prm.get("name", ""), prm.get("avatar"), owner_name)
        booking = booking.model_copy(update=billing.get(str(row["id"]), {}))
        bookings.append(_visible_to(booking, user))

    return bookings


# ---------------------------------------------------------------------------
# GET /api/bookings/{id}
# ---------------------------------------------------------------------------
@router.get("/{booking_id}", response_model=Booking)
async def get_booking(booking_id: str, user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)
    return _visible_to(_fetch_full_booking(booking_id, supabase), user)


# ---------------------------------------------------------------------------
# POST /api/bookings
# ---------------------------------------------------------------------------
@router.post("", response_model=Booking, status_code=status.HTTP_201_CREATED)
async def create_booking(body: BookingCreate, background_tasks: BackgroundTasks, user: dict = Depends(get_current_user)):
    supabase = get_supabase()

    # Validate prm exists and get owner
    try:
        prm_res = supabase.table("prms").select("id, name, avatar, created_by").eq("id", body.prmId).single().execute()
        if not prm_res.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prm not found")
        prm_data = prm_res.data
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prm not found")

    caller_is_admin = is_admin(user)
    # When an admin creates a booking, assign ownership to the PRM's owner
    owner_id = prm_data.get("created_by") or user["sub"]
    booking_owner = owner_id if caller_is_admin else user["sub"]

    # Validate address belongs to the PRM and is validated
    addr_lat: Optional[float] = body.lat
    addr_lng: Optional[float] = body.lng
    if body.addressId:
        try:
            addr_res = supabase.table("addresses").select("id, prm_id, validation_status, lat, lng").eq("id", body.addressId).single().execute()
            if not addr_res.data:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Address not found")
            addr_data = addr_res.data
            if str(addr_data.get("prm_id")) != str(body.prmId):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Address does not belong to this PRM")
            if addr_data.get("validation_status") != "validated":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Address is not validated")
            addr_lat = addr_data.get("lat")
            addr_lng = addr_data.get("lng")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Could not verify address")

    # Inherit is_demo from the booking owner's profile
    owner_profile = supabase.table("profiles").select("is_demo").eq("id", booking_owner).single().execute()
    inherited_is_demo = owner_profile.data.get("is_demo", False) if owner_profile.data else False

    # Freeze the current unit price on the booking (#69). If no price has been
    # configured yet the booking is still created, without price.
    unit_price = get_current_unit_price(supabase)

    payload = {
        "prm_id": body.prmId,
        "start_time": body.startTime,
        "end_time": body.endTime,
        "date": body.date,
        "address": body.address,
        "address_id": body.addressId,
        "lat": addr_lat,
        "lng": addr_lng,
        "service_reason": body.service_reason,
        "service_reason_notes": body.service_reason_notes,
        "observations": body.observations if caller_is_admin else None,
        "status": "SignPending",
        "user_id": booking_owner,
        "created_by": booking_owner,
        "created_by_admin": caller_is_admin,
        "is_demo": inherited_is_demo,
        "unit_price_cents": unit_price.amount_cents if unit_price else None,
        "currency": unit_price.currency if unit_price else None,
        # A voucher payment is set by consume_voucher_for_booking right after the insert.
        "payment_method": "single" if body.payment_method == "single" else None,
    }

    result = supabase.table("bookings").insert(payload).execute()
    booking_row = result.data[0]

    if body.payment_method == "voucher":
        # #71: charge one service of the owner's voucher. If there is no balance
        # left, undo the booking so it isn't left without a payment method.
        try:
            call_voucher_rpc(supabase, "consume_voucher_for_booking", {
                "p_booking_id": booking_row["id"],
                "p_actor_id": user["sub"],
            })
        except Exception:
            supabase.table("bookings").delete().eq("id", booking_row["id"]).execute()
            raise
        booking_row = (
            supabase.table("bookings").select("*").eq("id", booking_row["id"]).single().execute().data
        )

    booking = _row_to_booking(booking_row, prm_data["name"], prm_data.get("avatar"))

    background_tasks.add_task(
        _push_booking_update,
        booking_owner,
        "Reserva creada — firma pendiente",
        f"Reserva para {prm_data['name']} el {body.date}. Por favor firmá el contrato para confirmarla.",
        {"bookingId": str(booking.id), "action": "sign"},
    )
    return _visible_to(booking, user)


# ---------------------------------------------------------------------------
# PUT /api/bookings/{id}
# ---------------------------------------------------------------------------
@router.put("/{booking_id}", response_model=Booking)
async def update_booking(
    booking_id: str,
    body: BookingUpdate,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)

    field_map = {
        "startTime": "start_time",
        "endTime": "end_time",
        "date": "date",
        "address": "address",
        "addressId": "address_id",
        "lat": "lat",
        "lng": "lng",
        "status": "status",
        "service_reason": "service_reason",
        "service_reason_notes": "service_reason_notes",
        "observations": "observations",
    }

    raw = body.model_dump(exclude_unset=True)
    _assert_status_change_allowed(booking_id, raw.get("status"), supabase)
    if not is_admin(user):
        # Only admins may write observations; ignore silently so existing notes survive.
        raw.pop("observations", None)
    updates = {field_map.get(k, k): v for k, v in raw.items()}

    if updates:
        supabase.table("bookings").update(updates).eq("id", booking_id).execute()
    if updates.get("status") == "Completed":
        issue_service_invoice_safely(supabase, booking_id, user["sub"])

    booking = _fetch_full_booking(booking_id, supabase)
    background_tasks.add_task(
        _push_booking_update,
        user["sub"],
        "Reserva actualizada",
        f"La reserva para {booking.prmName} ha sido modificada.",
    )
    return _visible_to(booking, user)


# ---------------------------------------------------------------------------
# PATCH /api/bookings/{id}/status
# ---------------------------------------------------------------------------
@router.patch("/{booking_id}/status", response_model=Booking)
async def update_booking_status(
    booking_id: str,
    body: BookingStatusUpdate,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    require_admin(user)
    _assert_status_change_allowed(booking_id, body.status, supabase)
    supabase.table("bookings").update({"status": body.status}).eq("id", booking_id).execute()
    if body.status == "Completed":
        # #70: single-payment services are invoiced when completed.
        issue_service_invoice_safely(supabase, booking_id, user["sub"])
    booking = _fetch_full_booking(booking_id, supabase)

    background_tasks.add_task(
        _push_booking_update,
        user["sub"],
        "Estado de reserva actualizado",
        f"La reserva para {booking.prmName} ahora está {body.status}.",
    )

    # Send review request email when a service is marked as completed
    if body.status == "Completed":
        try:
            owner_result = (
                supabase.table("bookings")
                .select("created_by")
                .eq("id", booking_id)
                .single()
                .execute()
            )
            owner_id = (owner_result.data or {}).get("created_by")
            if owner_id:
                profile_result = (
                    supabase.table("profiles")
                    .select("email, first_name")
                    .eq("id", owner_id)
                    .single()
                    .execute()
                )
                profile = profile_result.data or {}
                if profile.get("email"):
                    send_review_request(
                        to_email=profile["email"],
                        user_name=profile.get("first_name") or "usuario",
                        booking_date=booking.date,
                    )
        except Exception as exc:
            logger.error("Could not send review request email for booking %s: %s", booking_id, exc)

    return _visible_to(booking, user)


# ---------------------------------------------------------------------------
# POST /api/bookings/{id}/sign
# ---------------------------------------------------------------------------
@router.post("/{booking_id}/sign", response_model=Booking)
async def sign_booking(
    booking_id: str,
    body: BookingSign,
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)

    row_res = (
        supabase.table("bookings")
        .select("*, prms(name, dni, avatar)")
        .eq("id", booking_id)
        .single()
        .execute()
    )
    if not row_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")

    row = row_res.data
    if row.get("status") != "SignPending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Booking is not awaiting signature",
        )

    prm = row.get("prms") or {}

    try:
        pdf_bytes = generate_contract_pdf(
            prm_name=prm.get("name", ""),
            prm_dni=prm.get("dni", ""),
            booking_date=str(row["date"]),
            signature_png_b64=body.signature_image,
        )

        # #70: keep the drawn signature on its own so receipts can embed it.
        # Best effort: a failure here must not block signing the contract.
        try:
            supabase.storage.from_("booking-contracts").upload(
                path=f"{booking_id}/signature.png",
                file=base64.b64decode(body.signature_image),
                file_options={"content-type": "image/png", "upsert": "true"},
            )
        except Exception as exc:
            logger.warning("Could not store signature image for booking %s: %s", booking_id, exc)

        storage_path = f"{booking_id}/contract.pdf"
        supabase.storage.from_("booking-contracts").upload(
            path=storage_path,
            file=pdf_bytes,
            file_options={"content-type": "application/pdf", "upsert": "true"},
        )
        url_res = supabase.storage.from_("booking-contracts").create_signed_url(
            path=storage_path,
            expires_in=315360000,
        )
        signed_url = url_res.get("signedURL", "")
        if not signed_url:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Could not generate signed URL for contract PDF",
            )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Contract PDF generation/upload failed for booking %s: %s", booking_id, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not generate or upload contract PDF",
        )

    now = datetime.now(timezone.utc).isoformat()
    supabase.table("bookings").update(
        {"status": "Approved", "signed_at": now, "signature_url": signed_url}
    ).eq("id", booking_id).execute()

    return _visible_to(_fetch_full_booking(booking_id, supabase), user)


# ---------------------------------------------------------------------------
# POST /api/bookings/{id}/cancel
# ---------------------------------------------------------------------------
@router.delete("/{booking_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_booking(
    booking_id: str,
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)
    # #71: a voucher-paid booking keeps its audit trail; it can only be cancelled
    # (and an admin then decides whether the service goes back to the voucher).
    invoiced = supabase.table("invoices").select("id").eq("booking_id", booking_id).limit(1).execute()
    if invoiced.data:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Invoiced bookings can't be deleted",
        )
    row = supabase.table("bookings").select("voucher_id").eq("id", booking_id).limit(1).execute()
    if row.data and row.data[0].get("voucher_id"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Voucher-paid bookings can't be deleted; cancel it instead",
        )
    supabase.table("bookings").delete().eq("id", booking_id).execute()


@router.post("/{booking_id}/cancel", response_model=Booking)
async def cancel_booking(
    booking_id: str,
    body: BookingCancel,
    user: dict = Depends(get_current_user),
):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)
    updates: dict = {"status": "Cancelled"}
    if body.reason:
        updates["service_reason_notes"] = body.reason

    supabase.table("bookings").update(updates).eq("id", booking_id).execute()
    return _visible_to(_fetch_full_booking(booking_id, supabase), user)


# ---------------------------------------------------------------------------
# POST /api/bookings/{id}/voucher-refund  (admin)
# #71: the admin confirms that the service of a cancelled voucher-paid booking
# goes back to its voucher. Only once per booking.
# ---------------------------------------------------------------------------
@router.post("/{booking_id}/voucher-refund", response_model=Booking)
async def refund_booking_voucher(
    booking_id: str,
    body: BookingVoucherRefund,
    user: dict = Depends(get_current_user),
):
    require_admin(user)
    supabase = get_supabase()
    call_voucher_rpc(supabase, "refund_voucher_for_booking", {
        "p_booking_id": booking_id,
        "p_actor_id": user["sub"],
        "p_note": body.note,
    })
    return _visible_to(_fetch_full_booking(booking_id, supabase), user)


# ---------------------------------------------------------------------------
# GET /api/bookings/{id}/invoice — #70
# PDF of the booking's valid invoice: the service invoice for single
# payments, the voucher's invoice for voucher payments. Owner or admin.
# ---------------------------------------------------------------------------
@router.get("/{booking_id}/invoice")
async def get_booking_invoice(booking_id: str, user: dict = Depends(get_current_user)):
    supabase = get_supabase()
    _assert_booking_access(booking_id, user, supabase)
    rows = (
        supabase.table("bookings").select("id, payment_method, voucher_id")
        .eq("id", booking_id).limit(1).execute().data
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    invoice_id = booking_billing_info(supabase, rows).get(booking_id, {}).get("invoice_id")
    if not invoice_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No invoice for this booking yet")
    filename, pdf, _ = invoice_pdf(supabase, invoice_id)
    return Response(content=pdf, media_type="application/pdf", headers=pdf_response_headers(filename))
